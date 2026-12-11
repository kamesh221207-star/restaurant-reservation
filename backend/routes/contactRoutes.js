const express = require("express");
const { getPool, sendDatabaseNotConfigured } = require("../config/db");
const { contactLimiter } = require("../middleware/rateLimiters");

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post("/", contactLimiter, async (req, res) => {
    const { name, email, message } = req.body;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100 ||
        typeof email !== "string" || !emailPattern.test(email) || email.length > 100 ||
        typeof message !== "string" || !message.trim() || message.trim().length > 2000) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name, email, and message (up to 2,000 characters)"
        });
    }

    try {
        const pool = await getPool();
        await pool.query(`
            INSERT INTO contact_messages (name, email, message)
            VALUES ($1, $2, $3)
        `, [name.trim(), email.trim(), message.trim()]);
        return res.status(201).json({
            success: true,
            message: "Thanks for getting in touch. Your message has been received."
        });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not save contact message:", error);
        return res.status(500).json({
            success: false,
            message: "Could not send your message at this time"
        });
    }
});

module.exports = router;
