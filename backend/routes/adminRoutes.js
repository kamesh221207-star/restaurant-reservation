const express = require("express");
const { getPool, sendDatabaseNotConfigured } = require("../config/db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();
router.use(requireAdmin);

router.get("/dashboard", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT
                (SELECT COUNT(*)::integer FROM customers) AS "totalCustomers",
                (SELECT COUNT(*)::integer FROM restaurant_tables) AS "totalTables",
                (SELECT COUNT(*)::integer FROM reservations) AS "totalReservations",
                (SELECT COUNT(*)::integer FROM reservations WHERE booking_status = 'Confirmed') AS "confirmedReservations",
                (SELECT COUNT(*)::integer FROM reservations WHERE booking_status = 'Cancelled') AS "cancelledReservations",
                (SELECT COUNT(*)::integer FROM restaurant_tables WHERE table_status = 'Available') AS "availableTables",
                (SELECT COUNT(*)::integer FROM restaurant_tables WHERE table_status = 'Unavailable') AS "unavailableTables"
        `);

        return res.json({ success: true, dashboard: result.rows[0] });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load admin dashboard:", error);
        return res.status(500).json({ success: false, message: "Could not load dashboard data" });
    }
});

router.get("/messages", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT message_id, name, email, message, submitted_at
            FROM contact_messages
            ORDER BY submitted_at DESC
        `);
        return res.json({ success: true, messages: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load contact messages:", error);
        return res.status(500).json({
            success: false,
            message: "Could not load contact messages"
        });
    }
});

module.exports = router;
