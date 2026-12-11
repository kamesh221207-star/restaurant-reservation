const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { parse } = require("pg-connection-string");

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

function connectionIdentity(connectionString) {
    const connection = parse(connectionString);
    return `${connection.host}:${connection.port || 5432}/${connection.database}`.toLowerCase();
}

test("PostgreSQL integration workflow", {
    skip: !testDatabaseUrl && "Set TEST_DATABASE_URL to a separate isolated test database",
    timeout: 60_000
}, async () => {
    const testConfig = parse(testDatabaseUrl);
    if (!/test/i.test(testConfig.database || "")) {
        throw new Error("Integration tests require an isolated PostgreSQL database whose name includes 'test'");
    }

    const envPath = path.resolve(__dirname, "../.env");
    if (fs.existsSync(envPath)) {
        const fileEnv = require("dotenv").parse(fs.readFileSync(envPath));
        const productionUrl = process.env.PRODUCTION_DATABASE_URL || fileEnv.PRODUCTION_DATABASE_URL;
        if (productionUrl && connectionIdentity(testDatabaseUrl) === connectionIdentity(productionUrl)) {
            throw new Error("TEST_DATABASE_URL must not point to the configured production database");
        }
    }

    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.JWT_SECRET = "local-postgresql-integration-test-secret";
    process.env.ADMIN_API_KEY = "local-postgresql-integration-test-admin-key";

    const database = new Pool({ connectionString: testDatabaseUrl });
    const customerIds = [];
    let tableId = null;
    let httpServer = null;
    const runId = randomUUID();
    const accountEmail = `integration-${runId}@example.test`;
    const registrationEmail = `registered-${runId}@example.test`;
    const contactEmail = `contact-${runId}@example.test`;
    const password = "integration-test-password";
    const bookingDate = "2099-12-10";
    const baseBooking = {
        booking_date: bookingDate,
        booking_time: "18:00",
        guests: 2
    };

    const { app } = require("../server");
    const backendDatabase = require("../config/db");

    async function request(baseUrl, endpoint, options = {}) {
        const headers = { ...(options.headers || {}) };
        if (options.token) headers.authorization = `Bearer ${options.token}`;
        const init = { method: options.method || "GET", headers };
        if (options.body !== undefined) {
            headers["content-type"] = "application/json";
            init.body = JSON.stringify(options.body);
        }
        const response = await fetch(`${baseUrl}${endpoint}`, init);
        return {
            status: response.status,
            body: await response.json()
        };
    }

    try {
        await database.query("SELECT 1");
        const firstPasswordHash = await bcrypt.hash(password, 4);
        const firstCustomer = await database.query(`
            INSERT INTO customers (name, email, phone, password_hash)
            VALUES ('Integration Guest', $1, '5550000001', NULL)
            RETURNING customer_id
        `, [accountEmail]);
        const customerId = firstCustomer.rows[0].customer_id;
        customerIds.push(customerId);
        await database.query(`
            INSERT INTO customer_accounts (customer_id, password_hash)
            VALUES ($1, $2)
        `, [customerId, firstPasswordHash]);

        const secondCustomer = await database.query(`
            INSERT INTO customers (name, email, phone, password_hash)
            VALUES ('Concurrent Guest', $1, '5550000002', $2)
            RETURNING customer_id
        `, [`concurrent-${runId}@example.test`, firstPasswordHash]);
        const secondCustomerId = secondCustomer.rows[0].customer_id;
        customerIds.push(secondCustomerId);

        const tableNumber = 900_000_000 + Math.floor(Math.random() * 90_000_000);
        const table = await database.query(`
            INSERT INTO restaurant_tables (table_number, capacity, table_status)
            VALUES ($1, 4, 'Available')
            RETURNING table_id
        `, [tableNumber]);
        tableId = table.rows[0].table_id;

        httpServer = app.listen(0);
        await new Promise((resolve, reject) => {
            httpServer.once("listening", resolve);
            httpServer.once("error", reject);
        });
        const baseUrl = `http://127.0.0.1:${httpServer.address().port}/api`;

        const login = await request(baseUrl, "/auth/login", {
            method: "POST",
            body: { email: accountEmail, password }
        });
        assert.equal(login.status, 200, "customer_accounts fallback login works");
        const token = login.body.token;

        const registration = await request(baseUrl, "/auth/register", {
            method: "POST",
            body: {
                name: "Registered Guest",
                email: registrationEmail,
                phone: "5550000003",
                password
            }
        });
        assert.equal(registration.status, 201);
        customerIds.push(registration.body.customer.customer_id);
        const registeredHash = await database.query(
            "SELECT password_hash FROM customers WHERE customer_id = $1",
            [registration.body.customer.customer_id]
        );
        assert.equal(await bcrypt.compare(password, registeredHash.rows[0].password_hash), true);

        const adminHeaders = { "x-admin-key": process.env.ADMIN_API_KEY };
        const duplicateEmailUpdate = await request(baseUrl, `/customers/${secondCustomerId}`, {
            method: "PUT",
            headers: adminHeaders,
            body: { name: "Concurrent Guest", email: accountEmail, phone: "5550000002" }
        });
        assert.equal(duplicateEmailUpdate.status, 409);

        const updatedCustomer = await request(baseUrl, `/customers/${registration.body.customer.customer_id}`, {
            method: "PUT",
            headers: adminHeaders,
            body: {
                name: "Updated Integration Guest",
                email: registrationEmail,
                phone: "5550000004"
            }
        });
        assert.equal(updatedCustomer.status, 200);
        const savedCustomer = await database.query(
            "SELECT name, phone FROM customers WHERE customer_id = $1",
            [registration.body.customer.customer_id]
        );
        assert.deepEqual(savedCustomer.rows[0], {
            name: "Updated Integration Guest",
            phone: "5550000004"
        });
        const deletedCustomer = await request(baseUrl,
            `/customers/${registration.body.customer.customer_id}`, {
                method: "DELETE",
                headers: adminHeaders
            });
        assert.equal(deletedCustomer.status, 200);

        const secondLogin = await request(baseUrl, "/auth/login", {
            method: "POST",
            body: { email: `concurrent-${runId}@example.test`, password }
        });
        assert.equal(secondLogin.status, 200);

        const availabilityPath = `/reservations/availability?date=${bookingDate}&time=18%3A00&guests=2`;
        const availability = await request(baseUrl, availabilityPath);
        assert.equal(availability.status, 200);
        assert.ok(availability.body.tables.some(item => item.table_id === tableId));

        const invalidDate = await request(baseUrl,
            "/reservations/availability?date=bad&time=25%3A99&guests=2");
        assert.equal(invalidDate.status, 400);
        const invalidGuests = await request(baseUrl,
            `/reservations/availability?date=${bookingDate}&time=18%3A00&guests=0`);
        assert.equal(invalidGuests.status, 400);

        const invalidBooking = await request(baseUrl, "/reservations", {
            method: "POST",
            token,
            body: { customer_id: customerId, table_id: tableId, ...baseBooking, booking_date: "bad" }
        });
        assert.equal(invalidBooking.status, 400);

        const invalidGuestBooking = await request(baseUrl, "/reservations", {
            method: "POST",
            token,
            body: { customer_id: customerId, table_id: tableId, ...baseBooking, guests: 0 }
        });
        assert.equal(invalidGuestBooking.status, 400);

        const reservation = await request(baseUrl, "/reservations", {
            method: "POST",
            token,
            body: { customer_id: customerId, table_id: tableId, ...baseBooking }
        });
        assert.equal(reservation.status, 201);

        const protectedDelete = await request(baseUrl, `/customers/${customerId}`, {
            method: "DELETE",
            headers: adminHeaders
        });
        assert.equal(protectedDelete.status, 409);

        const history = await request(baseUrl, `/reservations/customer/${customerId}`, { token });
        assert.equal(history.status, 200);
        assert.ok(history.body.reservations.some(item => item.reservation_id === reservation.body.reservation_id));

        const duplicate = await request(baseUrl, "/reservations", {
            method: "POST",
            token,
            body: { customer_id: customerId, table_id: tableId, ...baseBooking }
        });
        assert.equal(duplicate.status, 409);

        const overlap = await request(baseUrl, "/reservations", {
            method: "POST",
            token,
            body: {
                customer_id: customerId,
                table_id: tableId,
                ...baseBooking,
                booking_time: "18:30"
            }
        });
        assert.equal(overlap.status, 409);

        const concurrent = await Promise.all([
            request(baseUrl, "/reservations", {
                method: "POST",
                token,
                body: {
                    customer_id: customerId,
                    table_id: tableId,
                    ...baseBooking,
                    booking_time: "20:00"
                }
            }),
            request(baseUrl, "/reservations", {
                method: "POST",
                token: secondLogin.body.token,
                body: {
                    customer_id: secondCustomerId,
                    table_id: tableId,
                    ...baseBooking,
                    booking_time: "20:00"
                }
            })
        ]);
        assert.deepEqual(concurrent.map(item => item.status).sort(), [201, 409]);

        const cancelled = await request(baseUrl,
            `/reservations/${reservation.body.reservation_id}/cancel`, {
                method: "PUT",
                token,
                body: {}
            });
        assert.equal(cancelled.status, 200);
        const afterCancellation = await request(baseUrl, availabilityPath);
        assert.equal(afterCancellation.status, 200);
        assert.ok(afterCancellation.body.tables.some(item => item.table_id === tableId));

        const deniedAdmin = await request(baseUrl, "/admin/dashboard");
        assert.equal(deniedAdmin.status, 401);
        const allowedAdmin = await request(baseUrl, "/admin/dashboard", {
            headers: adminHeaders
        });
        assert.equal(allowedAdmin.status, 200);
        const customers = await request(baseUrl, "/customers", {
            headers: adminHeaders
        });
        assert.equal(customers.status, 200);

        const contact = await request(baseUrl, "/contact", {
            method: "POST",
            body: {
                name: "Integration Guest",
                email: contactEmail,
                message: `Integration-only message ${runId}`
            }
        });
        assert.equal(contact.status, 201);
        const storedContact = await database.query(
            "SELECT message_id FROM contact_messages WHERE email = $1",
            [contactEmail]
        );
        assert.equal(storedContact.rowCount, 1);
        const adminMessages = await request(baseUrl, "/admin/messages", {
            headers: adminHeaders
        });
        assert.equal(adminMessages.status, 200);
        assert.ok(adminMessages.body.messages.some(item => item.message_id === storedContact.rows[0].message_id));
    } finally {
        if (httpServer?.listening) {
            httpServer.closeAllConnections?.();
            await new Promise(resolve => httpServer.close(resolve));
        }
        try {
            if (customerIds.length) {
                await database.query("DELETE FROM reservations WHERE customer_id = ANY($1::integer[])", [customerIds]);
                await database.query("DELETE FROM customer_accounts WHERE customer_id = ANY($1::integer[])", [customerIds]);
                await database.query("DELETE FROM customers WHERE customer_id = ANY($1::integer[])", [customerIds]);
            }
            if (tableId !== null) {
                await database.query("DELETE FROM restaurant_tables WHERE table_id = $1", [tableId]);
            }
            await database.query("DELETE FROM contact_messages WHERE email = $1", [contactEmail]);
        } finally {
            await database.end();
            await backendDatabase.closePool();
        }
    }
});
