const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { getPool, sendDatabaseNotConfigured } = require("../config/db");
const { requireCustomer } = require("../middleware/auth");
const { authLoginLimiter, authRegisterLimiter } = require("../middleware/rateLimiters");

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

router.post("/register", authRegisterLimiter, async (req, res) => {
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

    try {
        const pool = await getPool();
        const passwordHash = await bcrypt.hash(password, 12);
        const result = await pool.query(`
            INSERT INTO customers (name, email, phone, password_hash)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (lower(email)) DO NOTHING
            RETURNING customer_id, name, email
        `, [name.trim(), email.trim(), phone.trim(), passwordHash]);

        const customerRecord = result.rows[0];
        if (!customerRecord) {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists"
            });
        }

        return res.status(201).json({
            success: true,
            message: "Your account has been created",
            token: createToken(customerRecord.customer_id),
            customer: customerRecord
        });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Customer registration failed:", error);
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Could not create your account"
        });
    }
});

router.post("/login", authLoginLimiter, async (req, res) => {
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
        const result = await pool.query(`
            SELECT c.customer_id, c.name, c.email,
                COALESCE(NULLIF(c.password_hash, ''), ca.password_hash) AS password_hash
            FROM customers c
            LEFT JOIN customer_accounts ca ON ca.customer_id = c.customer_id
            WHERE LOWER(c.email) = LOWER($1)
        `, [email.trim()]);

        const account = result.rows[0];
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
        if (sendDatabaseNotConfigured(res, error)) return;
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
        const result = await pool.query(`
            SELECT customer_id, name, email, phone
            FROM customers
            WHERE customer_id = $1
        `, [req.customerId]);

        if (!result.rows.length) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, customer: result.rows[0] });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load signed-in customer:", error);
        return res.status(500).json({ success: false, message: "Could not load your account" });
    }
});

module.exports = router;
