require("dotenv").config({
    path: require("node:path").join(__dirname, ".env")
});

const express = require("express");
const cors = require("cors");
const { getPool, sendDatabaseNotConfigured } = require("./config/db");
const customerRoutes = require("./routes/customerRoutes");
const tableRoutes = require("./routes/tableRoutes");
const reservationRoutes = require("./routes/reservationRoutes");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const contactRoutes = require("./routes/contactRoutes");

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
    .split(",")
    .map(origin => origin.trim());

app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error("Origin is not allowed by CORS"));
    }
}));
app.use(express.json({ limit: "20kb" }));
app.use((req, res, next) => {
    const bodyRequired = req.method === "POST" ||
        (req.method === "PUT" && !req.path.endsWith("/cancel"));

    if (bodyRequired && req.body === undefined) {
        return res.status(400).json({ success: false, message: "A JSON request body is required" });
    }
    if (req.body !== undefined &&
        (req.body === null || typeof req.body !== "object" || Array.isArray(req.body))) {
        return res.status(400).json({ success: false, message: "A JSON object is required" });
    }
    return next();
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/contact", contactRoutes);

// Customer Routes
app.use("/api/customers", customerRoutes);

// Table Routes
app.use("/api/tables", tableRoutes);

// Reservation Routes
app.use("/api/reservations", reservationRoutes);

// Home route
app.get("/", (req, res) => {
    res.send("Restaurant Reservation Backend is Running!");
});

// Health route
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Backend is working!"
    });
});

// Database test route
app.get("/api/db-test", async (req, res) => {
    try {
        const pool = await getPool();
        await pool.query("SELECT 1");

        res.json({
            success: true,
            message: "Database connected successfully"
        });

    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Database Error:", error);

        res.status(500).json({
            success: false,
            message: "Database connection failed"
        });
    }
});

app.use((req, res) => {
    res.status(404).json({ success: false, message: "Endpoint not found" });
});

app.use((error, req, res, next) => {
    console.error("Request failed:", error);
    if (res.headersSent) {
        return next(error);
    }

    const status = error.statusCode || error.status || 500;
    const message = status >= 500
        ? "Internal server error"
        : status === 413
            ? "Request body is too large"
            : "Invalid request";
    return res.status(status).json({ success: false, message });
});

let server = null;
if (require.main === module) {
    const PORT = Number(process.env.PORT) || 5000;
    server = app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
}

module.exports = { app, server };
