const express = require("express");
const { getPool, sendDatabaseNotConfigured, withTransaction } = require("../config/db");
const { requireAdmin, requireCustomerOrAdmin } = require("../middleware/auth");
const { customerCreateLimiter } = require("../middleware/rateLimiters");

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validCustomerDetails({ name, email, phone }) {
    return typeof name === "string" && name.trim().length > 0 && name.trim().length <= 100 &&
        typeof email === "string" && email.length <= 100 && emailPattern.test(email) &&
        typeof phone === "string" && phone.trim().length > 0 && phone.trim().length <= 15;
}

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
}

router.post("/", customerCreateLimiter, async (req, res) => {
    const { name, email, phone } = req.body;
    if (!validCustomerDetails({ name, email, phone })) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name, email, and phone number"
        });
    }

    try {
        const pool = await getPool();
        await pool.query(`
            INSERT INTO customers (name, email, phone)
            VALUES ($1, $2, $3)
        `, [name.trim(), email.trim(), phone.trim()]);

        return res.status(201).json({
            success: true,
            message: "Customer registered successfully"
        });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not register customer:", error);
        return res.status(500).json({ success: false, message: "Could not register customer" });
    }
});

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT customer_id, name, email, phone
            FROM customers
            ORDER BY name
        `);
        return res.json({ success: true, customers: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load customers:", error);
        return res.status(500).json({ success: false, message: "Could not load customers" });
    }
});

router.get("/:id", requireCustomerOrAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    if (req.customerId && req.customerId !== id) {
        return res.status(403).json({ success: false, message: "You can only view your own account" });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT customer_id, name, email, phone
            FROM customers
            WHERE customer_id = $1
        `, [id]);
        if (!result.rows.length) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, customer: result.rows[0] });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load customer:", error);
        return res.status(500).json({ success: false, message: "Could not load customer" });
    }
});

router.put("/:id", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    const { name, email, phone } = req.body;
    if (!validCustomerDetails({ name, email, phone })) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name, email, and phone number"
        });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
            UPDATE customers
            SET name = $1, email = $2, phone = $3
            WHERE customer_id = $4
        `, [name.trim(), email.trim(), phone.trim(), id]);
        if (!result.rowCount) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, message: "Customer updated successfully" });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "A customer with this email already exists"
            });
        }
        console.error("Could not update customer:", error);
        return res.status(500).json({ success: false, message: "Could not update customer" });
    }
});

router.delete("/:id", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }

    try {
        const pool = await getPool();
        const deleted = await withTransaction(async client => {
            const existing = await client.query(
                "SELECT customer_id FROM customers WHERE customer_id = $1 FOR UPDATE",
                [id]
            );
            if (!existing.rowCount) {
                return false;
            }
            await client.query("DELETE FROM customer_accounts WHERE customer_id = $1", [id]);
            const result = await client.query(
                "DELETE FROM customers WHERE customer_id = $1",
                [id]
            );
            return result.rowCount > 0;
        }, pool);
        if (!deleted) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, message: "Customer deleted successfully" });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        if (error.code === "23503") {
            return res.status(409).json({
                success: false,
                message: "This customer has reservation records and cannot be deleted"
            });
        }
        console.error("Could not delete customer:", error);
        return res.status(500).json({ success: false, message: "Could not delete customer" });
    }
});

module.exports = router;
