const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const originalEnvironment = {
    ADMIN_API_KEY: process.env.ADMIN_API_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_SECRET: process.env.JWT_SECRET
};
process.env.ADMIN_API_KEY = "no-database-test-admin-key";
process.env.DATABASE_URL = "";
process.env.JWT_SECRET = "no-database-test-jwt-secret";

const { app } = require("../server");
delete process.env.DATABASE_URL;

const adminHeaders = { "x-admin-key": process.env.ADMIN_API_KEY };
const customerHeaders = {
    authorization: `Bearer ${jwt.sign(
        { customerId: 7 },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    )}`
};
const databaseUnavailable = {
    success: false,
    message: "Database is not configured."
};

test("server starts without DATABASE_URL and database routes return 503", async () => {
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
        return {
            status: response.status,
            body: await response.json()
        };
    }

    try {
        const health = await request("/api/health");
        assert.equal(health.status, 200);
        assert.equal(health.body.success, true);

        for (const path of ["/api/db-test", "/api/tables/available"]) {
            const response = await request(path);
            assert.equal(response.status, 503);
            assert.deepEqual(response.body, databaseUnavailable);
        }

        const unauthenticatedAdmin = await request("/api/admin/dashboard");
        assert.equal(unauthenticatedAdmin.status, 401);
        assert.equal(unauthenticatedAdmin.body.message, "Admin access required");

        const authenticatedAdmin = await request("/api/admin/dashboard", {
            headers: adminHeaders
        });
        assert.equal(authenticatedAdmin.status, 503);
        assert.deepEqual(authenticatedAdmin.body, databaseUnavailable);

        const unauthenticatedCustomer = await request("/api/auth/me");
        assert.equal(unauthenticatedCustomer.status, 401);

        const authenticatedCustomer = await request("/api/auth/me", {
            headers: customerHeaders
        });
        assert.equal(authenticatedCustomer.status, 503);
        assert.deepEqual(authenticatedCustomer.body, databaseUnavailable);

        const attemptedWrite = await request("/api/contact", {
            method: "POST",
            body: {
                name: "Test Guest",
                email: "guest@example.test",
                message: "This must not be stored without a database."
            }
        });
        assert.equal(attemptedWrite.status, 503);
        assert.deepEqual(attemptedWrite.body, databaseUnavailable);
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
        for (const [key, value] of Object.entries(originalEnvironment)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
});
