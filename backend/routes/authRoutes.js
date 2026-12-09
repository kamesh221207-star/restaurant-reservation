const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { getPool, sql } = require("../config/db");
const { requireCustomer } = require("../middleware/auth");

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createToken(customerId) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        const error = new Error("Customer sign-in is not configured on the server");
        error.statusCode = 503;
        throw error;
    }

    return jwt.sign({ customerId }, secret, { expiresIn: "12h" });
}

router.post("/register", async (req, res) => {
    const { name, email, phone, password } = req.body;

    if (typeof name !== "string" || !name.trim() || name.trim().length > 100 ||
        typeof email !== "string" || !emailPattern.test(email) || email.length > 100 ||
        typeof phone !== "string" || !phone.trim() || phone.trim().length > 15 ||
        typeof password !== "string" || password.length < 8 ||
        Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({
            success: false,
            message: "Enter valid customer details and a password of 8 to 72 UTF-8 bytes"
        });
    }

    if (!process.env.JWT_SECRET) {
        return res.status(503).json({
            success: false,
            message: "Customer sign-in is not configured on the server"
        });
    }

    let transaction;
    try {
        const pool = await getPool();
        transaction = new sql.Transaction(pool);
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        const existing = await new sql.Request(transaction)
            .input("email", sql.VarChar(100), email.trim())
            .query("SELECT customer_id FROM Customers WHERE LOWER(email) = LOWER(@email)");

        if (existing.recordset.length) {
            await transaction.rollback();
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists"
            });
        }

        const customer = await new sql.Request(transaction)
            .input("name", sql.VarChar(100), name.trim())
            .input("email", sql.VarChar(100), email.trim())
            .input("phone", sql.VarChar(15), phone.trim())
            .input("passwordHash", sql.VarChar(255), await bcrypt.hash(password, 12))
            .query(`
                INSERT INTO Customers (name, email, phone, password_hash)
                OUTPUT INSERTED.customer_id, INSERTED.name, INSERTED.email
                VALUES (@name, @email, @phone, @passwordHash)
            `);

        const customerRecord = customer.recordset[0];

        await transaction.commit();
        return res.status(201).json({
            success: true,
            message: "Your account has been created",
            token: createToken(customerRecord.customer_id),
            customer: customerRecord
        });
    } catch (error) {
        if (transaction && transaction._aborted !== true) {
            try {
                await transaction.rollback();
            } catch (rollbackError) {
                console.error("Could not roll back customer registration:", rollbackError);
            }
        }

        console.error("Customer registration failed:", error);
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Could not create your account"
        });
    }
});

router.post("/login", async (req, res) => {
    const { email, password } = req.body;
    if (typeof email !== "string" || !emailPattern.test(email) ||
        typeof password !== "string" || !password ||
        Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid email and password"
        });
    }

    if (!process.env.JWT_SECRET) {
        return res.status(503).json({
            success: false,
            message: "Customer sign-in is not configured on the server"
        });
    }

    try {
        const pool = await getPool();
        const result = await pool.request()
            .input("email", sql.VarChar(100), email.trim())
            .query(`
                SELECT customer_id, name, email, password_hash
                FROM Customers
                WHERE LOWER(email) = LOWER(@email)
            `);

        const account = result.recordset[0];
        if (!account || !account.password_hash ||
            !await bcrypt.compare(password, account.password_hash)) {
            return res.status(401).json({
                success: false,
                message: "Email or password is incorrect"
            });
        }

        return res.json({
            success: true,
            message: "Signed in successfully",
            token: createToken(account.customer_id),
            customer: {
                customer_id: account.customer_id,
                name: account.name,
                email: account.email
            }
        });
    } catch (error) {
        console.error("Customer sign-in failed:", error);
        return res.status(500).json({
            success: false,
            message: "Could not sign in at this time"
        });
    }
});

router.get("/me", requireCustomer, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request()
            .input("customerId", sql.Int, req.customerId)
            .query(`
                SELECT customer_id, name, email, phone
                FROM Customers
                WHERE customer_id = @customerId
            `);

        if (!result.recordset.length) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, customer: result.recordset[0] });
    } catch (error) {
        console.error("Could not load signed-in customer:", error);
        return res.status(500).json({ success: false, message: "Could not load your account" });
    }
});

module.exports = router;
