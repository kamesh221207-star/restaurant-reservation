const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "route-tests-only-jwt-secret";
process.env.ADMIN_API_KEY = "route-tests-only-admin-key";

class FakePool {
    steps = [];
    calls = [];

    script(steps) {
        this.steps = [...steps];
        this.calls = [];
    }

    async query(text, values = []) {
        const step = this.steps.shift();
        assert.ok(step, `Unexpected query: ${text}`);
        assert.match(text, step.match);
        if (step.values) {
            assert.deepEqual(values, step.values);
        }
        this.calls.push({ text, values });
        if (step.error) {
            throw step.error;
        }
        const rows = step.rows || [];
        return {
            rows,
            rowCount: step.rowCount === undefined ? rows.length : step.rowCount
        };
    }

    async connect() {
        return {
            query: (text, values) => this.query(text, values),
            release() {}
        };
    }

    assertDone() {
        assert.equal(this.steps.length, 0, "Not all expected SQL statements were executed");
    }
}

const fakePool = new FakePool();
const database = require("../config/db");
database.getPool = () => fakePool;
const { app } = require("../server");

const adminHeaders = { "x-admin-key": process.env.ADMIN_API_KEY };
const customerToken = jwt.sign(
    { customerId: 7 },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
);
const customerHeaders = { authorization: `Bearer ${customerToken}` };
const reservation = {
    customer_id: 7,
    table_id: 3,
    booking_date: "2099-12-10",
    booking_time: "18:30",
    guests: 2
};

function step(match, options = {}) {
    return { match, ...options };
}

test("PostgreSQL-backed API routes preserve HTTP behavior", { concurrency: false }, async t => {
    const server = app.listen(0);
    await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    async function request(path, options = {}) {
        const headers = { ...(options.headers || {}) };
        const init = { method: options.method || "GET", headers };
        if (options.body !== undefined) {
            headers["content-type"] = "application/json";
            init.body = JSON.stringify(options.body);
        }
        const response = await fetch(`${baseUrl}${path}`, init);
        const contentType = response.headers.get("content-type") || "";
        const body = contentType.includes("application/json")
            ? await response.json()
            : await response.text();
        return { status: response.status, body };
    }

    async function expectRequest(path, options, expectedStatus, expectedMessage) {
        const response = await request(path, options);
        assert.equal(response.status, expectedStatus);
        if (expectedMessage) {
            assert.equal(response.body.message, expectedMessage);
        }
        fakePool.assertDone();
        return response;
    }

    try {
        await t.test("health and database checks", async () => {
            fakePool.script([]);
            assert.equal((await request("/")).body, "Restaurant Reservation Backend is Running!");
            assert.equal((await request("/api/health")).body.success, true);

            fakePool.script([step(/SELECT 1/)]);
            await expectRequest("/api/db-test", undefined, 200);

            const databaseError = Object.assign(new Error("simulated database failure"), {
                code: "ECONNREFUSED"
            });
            fakePool.script([step(/SELECT 1/, { error: databaseError })]);
            await expectRequest("/api/db-test", undefined, 500, "Database connection failed");
        });

        await t.test("transaction helper rolls back on failure", async () => {
            fakePool.script([step(/BEGIN/), step(/ROLLBACK/)]);
            await assert.rejects(
                database.withTransaction(async () => {
                    throw new Error("simulated transaction failure");
                }, fakePool),
                /simulated transaction failure/
            );
            fakePool.assertDone();
        });

        await t.test("customer registration and account retrieval", async () => {
            fakePool.script([step(/INSERT INTO customers/, { rowCount: 1 })]);
            await expectRequest("/api/customers", {
                method: "POST",
                body: { name: "Guest", email: "guest@example.test", phone: "5551234567" }
            }, 201);

            fakePool.script([step(/SELECT customer_id, name, email, phone\s+FROM customers/)]);
            const list = await expectRequest("/api/customers", {
                headers: adminHeaders
            }, 200);
            assert.deepEqual(list.body.customers, []);

            fakePool.script([step(/WHERE customer_id = \$1/, {
                rows: [{ customer_id: 7, name: "Guest", email: "guest@example.test", phone: "5551234567" }]
            })]);
            const detail = await expectRequest("/api/customers/7", {
                headers: customerHeaders
            }, 200);
            assert.equal(detail.body.customer.customer_id, 7);

            fakePool.script([step(/UPDATE customers/, { rowCount: 1 })]);
            await expectRequest("/api/customers/7", {
                method: "PUT",
                headers: adminHeaders,
                body: { name: "Guest Updated", email: "guest@example.test", phone: "5557654321" }
            }, 200);

            fakePool.script([
                step(/BEGIN/),
                step(/SELECT customer_id FROM customers/, { rows: [{ customer_id: 7 }] }),
                step(/DELETE FROM customer_accounts/, { rowCount: 0 }),
                step(/DELETE FROM customers/, { rowCount: 1 }),
                step(/COMMIT/)
            ]);
            await expectRequest("/api/customers/7", {
                method: "DELETE",
                headers: adminHeaders
            }, 200);
        });

        await t.test("customer authentication hashes passwords and issues tokens", async () => {
            fakePool.script([step(/INSERT INTO customers/, {
                rows: [{ customer_id: 7, name: "Guest", email: "guest@example.test" }]
            })]);
            const registered = await expectRequest("/api/auth/register", {
                method: "POST",
                body: {
                    name: "Guest",
                    email: "guest@example.test",
                    phone: "5551234567",
                    password: "A-strong-test-password"
                }
            }, 201, "Your account has been created");
            assert.ok(registered.body.token);
            assert.equal(await bcrypt.compare(
                "A-strong-test-password",
                fakePool.calls[0].values[3]
            ), true);
            assert.equal(registered.body.customer.customer_id, 7);

            fakePool.script([step(/INSERT INTO customers/, { rowCount: 0 })]);
            await expectRequest("/api/auth/register", {
                method: "POST",
                body: {
                    name: "Guest",
                    email: "guest@example.test",
                    phone: "5551234567",
                    password: "A-strong-test-password"
                }
            }, 409, "An account with this email already exists");

            const passwordHash = await bcrypt.hash("correct-password", 4);
            fakePool.script([step(/COALESCE\(NULLIF\(c\.password_hash, ''\), ca\.password_hash\)[\s\S]+LEFT JOIN customer_accounts ca[\s\S]+WHERE LOWER\(c\.email\)/, {
                rows: [{
                    customer_id: 7,
                    name: "Guest",
                    email: "guest@example.test",
                    password_hash: passwordHash
                }]
            })]);
            const loggedIn = await expectRequest("/api/auth/login", {
                method: "POST",
                body: { email: "guest@example.test", password: "correct-password" }
            }, 200, "Signed in successfully");
            assert.ok(loggedIn.body.token);

            fakePool.script([step(/COALESCE\(NULLIF\(c\.password_hash, ''\), ca\.password_hash\)[\s\S]+LEFT JOIN customer_accounts ca[\s\S]+WHERE LOWER\(c\.email\)/, {
                rows: [{
                    customer_id: 7,
                    name: "Guest",
                    email: "guest@example.test",
                    password_hash: passwordHash
                }]
            })]);
            await expectRequest("/api/auth/login", {
                method: "POST",
                body: { email: "guest@example.test", password: "incorrect-password" }
            }, 401, "Email or password is incorrect");

            fakePool.script([step(/SELECT customer_id, name, email, phone/, {
                rows: [{ customer_id: 7, name: "Guest", email: "guest@example.test", phone: "5551234567" }]
            })]);
            const me = await expectRequest("/api/auth/me", {
                headers: customerHeaders
            }, 200);
            assert.equal(me.body.success, true);
        });

        await t.test("public authentication and contact routes enforce per-IP limits", async () => {
            const loginIp = "198.51.100.17";
            for (let attempt = 0; attempt < 10; attempt += 1) {
                const response = await request("/api/auth/login", {
                    method: "POST",
                    headers: { "x-forwarded-for": loginIp },
                    body: {}
                });
                assert.equal(response.status, 400);
            }
            const blockedLogin = await request("/api/auth/login", {
                method: "POST",
                headers: { "x-forwarded-for": loginIp },
                body: {}
            });
            assert.equal(blockedLogin.status, 429);
            assert.equal(blockedLogin.body.message, "Too many requests. Please try again later.");

            const contactIp = "198.51.100.18";
            for (let attempt = 0; attempt < 5; attempt += 1) {
                const response = await request("/api/contact", {
                    method: "POST",
                    headers: { "x-forwarded-for": contactIp },
                    body: {}
                });
                assert.equal(response.status, 400);
            }
            const blockedContact = await request("/api/contact", {
                method: "POST",
                headers: { "x-forwarded-for": contactIp },
                body: {}
            });
            assert.equal(blockedContact.status, 429);
            fakePool.assertDone();
        });

        await t.test("table listing and management", async () => {
            fakePool.script([step(/FROM restaurant_tables\s+ORDER BY table_number/)]);
            await expectRequest("/api/tables", { headers: adminHeaders }, 200);

            fakePool.script([step(/table_status = 'Available'/)]);
            await expectRequest("/api/tables/available", undefined, 200);

            fakePool.script([step(/table_status = 'Unavailable'/)]);
            await expectRequest("/api/tables/unavailable", { headers: adminHeaders }, 200);

            fakePool.script([step(/UPDATE restaurant_tables/, { rowCount: 1 })]);
            await expectRequest("/api/tables/3/status", {
                method: "PUT",
                headers: adminHeaders,
                body: { table_status: "Unavailable" }
            }, 200);

            fakePool.script([step(/INSERT INTO restaurant_tables/, {
                rows: [{ table_id: 9 }]
            })]);
            const added = await expectRequest("/api/tables", {
                method: "POST",
                headers: adminHeaders,
                body: { table_number: 9, capacity: 4 }
            }, 201);
            assert.equal(added.body.table_id, 9);
        });

        await t.test("availability and reservation creation", async () => {
            fakePool.script([step(/FROM reservations r/, {
                rows: [{ table_id: 3, table_number: 3, capacity: 4, table_status: "Available" }]
            })]);
            const availability = await expectRequest(
                "/api/reservations/availability?date=2099-12-10&time=18%3A30&guests=2",
                undefined,
                200
            );
            assert.equal(availability.body.tables[0].table_id, 3);

            fakePool.script([]);
            await expectRequest(
                "/api/reservations/availability?date=bad&time=25%3A99&guests=0",
                undefined,
                400
            );

            fakePool.script([
                step(/BEGIN/),
                step(/FROM customers WHERE customer_id = \$1/, { rows: [{ customer_id: 7 }] }),
                step(/FROM restaurant_tables\s+WHERE table_id = \$1\s+FOR UPDATE/, {
                    rows: [{ table_id: 3, table_number: 3, capacity: 4, table_status: "Available" }]
                }),
                step(/FROM reservations r/, { rowCount: 0 }),
                step(/INSERT INTO reservations/, { rows: [{ reservation_id: 21 }] }),
                step(/COMMIT/)
            ]);
            const created = await expectRequest("/api/reservations", {
                method: "POST",
                headers: customerHeaders,
                body: reservation
            }, 201, "Table reserved successfully");
            assert.equal(created.body.reservation_id, 21);

            fakePool.script([
                step(/BEGIN/),
                step(/FROM customers WHERE customer_id = \$1/, { rows: [{ customer_id: 7 }] }),
                step(/FROM restaurant_tables\s+WHERE table_id = \$1\s+FOR UPDATE/, {
                    rows: [{ table_id: 3, table_number: 3, capacity: 4, table_status: "Available" }]
                }),
                step(/FROM reservations r/, { rows: [{ reservation_id: 21 }] }),
                step(/COMMIT/)
            ]);
            await expectRequest("/api/reservations", {
                method: "POST",
                headers: customerHeaders,
                body: reservation
            }, 409, "This table is already booked for that time");
        });

        await t.test("reservation listing, editing, and cancellation", async () => {
            fakePool.script([step(/WHERE r.customer_id = \$1/)]);
            await expectRequest("/api/reservations/customer/7", {
                headers: customerHeaders
            }, 200);

            fakePool.script([step(/INNER JOIN restaurant_tables t/)]);
            await expectRequest("/api/reservations", { headers: adminHeaders }, 200);

            fakePool.script([step(/WHERE r.reservation_id = \$1/, {
                rows: [{ reservation_id: 21, customer_id: 7, table_id: 3 }]
            })]);
            const detail = await expectRequest("/api/reservations/21", {
                headers: adminHeaders
            }, 200);
            assert.equal(detail.body.reservation.reservation_id, 21);

            fakePool.script([
                step(/BEGIN/),
                step(/FROM reservations\s+WHERE reservation_id = \$1\s+FOR UPDATE/, {
                    rows: [{ reservation_id: 21, table_id: 3, booking_status: "Confirmed" }]
                }),
                step(/FROM restaurant_tables\s+WHERE table_id = \$1\s+FOR UPDATE/, {
                    rows: [{ table_id: 3, capacity: 4, table_status: "Available" }]
                }),
                step(/FROM customers WHERE customer_id = \$1/, { rows: [{ customer_id: 7 }] }),
                step(/FROM reservations r/, { rowCount: 0 }),
                step(/UPDATE reservations\s+SET customer_id/, { rowCount: 1 }),
                step(/COMMIT/)
            ]);
            await expectRequest("/api/reservations/21", {
                method: "PUT",
                headers: adminHeaders,
                body: reservation
            }, 200, "Reservation updated successfully");

            fakePool.script([step(/UPDATE reservations\s+SET booking_status = 'Cancelled'/, {
                rows: [{ reservation_id: 21 }]
            })]);
            await expectRequest("/api/reservations/21/cancel", {
                method: "PUT",
                headers: customerHeaders,
                body: {}
            }, 200, "Reservation cancelled successfully");
        });

        await t.test("admin data and contact messages", async () => {
            fakePool.script([]);
            await expectRequest("/api/admin/dashboard", undefined, 401, "Admin access required");

            fakePool.script([step(/SELECT COUNT\(\*\)::integer FROM customers/)]);
            const dashboard = await expectRequest("/api/admin/dashboard", {
                headers: adminHeaders
            }, 200);
            assert.equal(dashboard.body.success, true);

            fakePool.script([step(/FROM contact_messages\s+ORDER BY submitted_at DESC/)]);
            await expectRequest("/api/admin/messages", { headers: adminHeaders }, 200);

            fakePool.script([step(/INSERT INTO contact_messages/, { rowCount: 1 })]);
            await expectRequest("/api/contact", {
                method: "POST",
                body: { name: "Guest", email: "guest@example.test", message: "A test message" }
            }, 201, "Thanks for getting in touch. Your message has been received.");
        });

        await t.test("missing routes return JSON 404", async () => {
            fakePool.script([]);
            const missing = await expectRequest("/api/not-a-route", undefined, 404, "Endpoint not found");
            assert.equal(missing.body.success, false);
        });
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
});
