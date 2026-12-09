const express = require("express");
const { getPool, sql } = require("../config/db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
}

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT table_id, table_number, capacity, table_status
            FROM RestaurantTables
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.recordset });
    } catch (error) {
        console.error("Could not load tables:", error);
        return res.status(500).json({ success: false, message: "Could not load tables" });
    }
});

router.get("/available", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT table_id, table_number, capacity, table_status
            FROM RestaurantTables
            WHERE table_status = 'Available'
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.recordset });
    } catch (error) {
        console.error("Could not load available tables:", error);
        return res.status(500).json({ success: false, message: "Could not load available tables" });
    }
});

router.get("/unavailable", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT table_id, table_number, capacity, table_status
            FROM RestaurantTables
            WHERE table_status = 'Unavailable'
            ORDER BY table_number
        `);
        return res.json({ success: true, tables: result.recordset });
    } catch (error) {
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
        const result = await pool.request()
            .input("id", sql.Int, id)
            .input("status", sql.VarChar(20), table_status)
            .query(`
                UPDATE RestaurantTables SET table_status = @status
                WHERE table_id = @id
            `);
        if (!result.rowsAffected[0]) {
            return res.status(404).json({ success: false, message: "Table not found" });
        }
        return res.json({ success: true, message: "Table status updated successfully" });
    } catch (error) {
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
        const result = await pool.request()
            .input("number", sql.Int, table_number)
            .input("capacity", sql.Int, capacity)
            .query(`
                INSERT INTO RestaurantTables (table_number, capacity, table_status)
                OUTPUT INSERTED.table_id
                VALUES (@number, @capacity, 'Available')
            `);
        return res.status(201).json({
            success: true,
            message: "Restaurant table added successfully",
            table_id: result.recordset[0].table_id
        });
    } catch (error) {
        console.error("Could not add table:", error);
        return res.status(500).json({ success: false, message: "Could not add table" });
    }
});

module.exports = router;
