const express = require("express");
const { getPool } = require("../config/db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();
router.use(requireAdmin);

router.get("/dashboard", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT
                (SELECT COUNT(*) FROM Customers) AS totalCustomers,
                (SELECT COUNT(*) FROM RestaurantTables) AS totalTables,
                (SELECT COUNT(*) FROM Reservations) AS totalReservations,
                (SELECT COUNT(*) FROM Reservations WHERE booking_status = 'Confirmed') AS confirmedReservations,
                (SELECT COUNT(*) FROM Reservations WHERE booking_status = 'Cancelled') AS cancelledReservations,
                (SELECT COUNT(*) FROM RestaurantTables WHERE table_status = 'Available') AS availableTables,
                (SELECT COUNT(*) FROM RestaurantTables WHERE table_status = 'Unavailable') AS unavailableTables
        `);

        return res.json({ success: true, dashboard: result.recordset[0] });
    } catch (error) {
        console.error("Could not load admin dashboard:", error);
        return res.status(500).json({ success: false, message: "Could not load dashboard data" });
    }
});

router.get("/messages", async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT message_id, name, email, message, submitted_at
            FROM ContactMessages
            ORDER BY submitted_at DESC
        `);
        return res.json({ success: true, messages: result.recordset });
    } catch (error) {
        console.error("Could not load contact messages:", error);
        return res.status(500).json({
            success: false,
            message: "Could not load contact messages"
        });
    }
});

module.exports = router;
