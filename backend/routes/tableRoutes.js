const express = require("express");
const { getPool, sendDatabaseNotConfigured } = require("../config/db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
}

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT table_id, table_number, capacity, table_status
            FROM restaurant_tables
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load tables:", error);
        return res.status(500).json({ success: false, message: "Could not load tables" });
    }
});

router.get("/available", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT table_id, table_number, capacity, table_status
            FROM restaurant_tables
            WHERE table_status = 'Available'
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load available tables:", error);
        return res.status(500).json({ success: false, message: "Could not load available tables" });
    }
});

router.get("/unavailable", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT table_id, table_number, capacity, table_status
            FROM restaurant_tables
            WHERE table_status = 'Unavailable'
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load unavailable tables:", error);
        return res.status(500).json({ success: false, message: "Could not load unavailable tables" });
    }
});

router.put("/:id/status", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    const { table_status } = req.body;
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid table ID" });
    }
    if (!["Available", "Unavailable"].includes(table_status)) {
        return res.status(400).json({ success: false, message: "Invalid table status" });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
            UPDATE restaurant_tables
            SET table_status = $1
            WHERE table_id = $2
        `, [table_status, id]);
        if (!result.rowCount) {
            return res.status(404).json({ success: false, message: "Table not found" });
        }
        return res.json({ success: true, message: "Table status updated successfully" });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not update table status:", error);
        return res.status(500).json({ success: false, message: "Could not update table status" });
    }
});

router.post("/", requireAdmin, async (req, res) => {
    const { table_number, capacity } = req.body;
    if (!Number.isSafeInteger(table_number) || table_number <= 0 ||
        table_number > 2147483647 ||
        !Number.isSafeInteger(capacity) || capacity <= 0 || capacity > 2147483647) {
        return res.status(400).json({
            success: false,
            message: "Enter a positive whole table number and capacity"
        });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
            INSERT INTO restaurant_tables (table_number, capacity, table_status)
            VALUES ($1, $2, 'Available')
            RETURNING table_id
        `, [table_number, capacity]);
        return res.status(201).json({
            success: true,
            message: "Restaurant table added successfully",
            table_id: result.rows[0].table_id
        });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not add table:", error);
        return res.status(500).json({ success: false, message: "Could not add table" });
    }
});

module.exports = router;
