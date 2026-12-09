const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

function isAdminRequest(req) {
    const configuredKey = process.env.ADMIN_API_KEY;
    const suppliedKey = req.get("x-admin-key");

    if (!configuredKey || !suppliedKey) {
        return false;
    }

    const configured = Buffer.from(configuredKey);
    const supplied = Buffer.from(suppliedKey);
    return configured.length === supplied.length &&
        crypto.timingSafeEqual(configured, supplied);
}

function requireAdmin(req, res, next) {
    if (!process.env.ADMIN_API_KEY) {
        return res.status(503).json({
            success: false,
            message: "Admin access is not configured on the server"
        });
    }

    if (!isAdminRequest(req)) {
        return res.status(401).json({
            success: false,
            message: "Admin access required"
        });
    }

    next();
}

function requireCustomer(req, res, next) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        return res.status(503).json({
            success: false,
            message: "Customer sign-in is not configured on the server"
        });
    }

    const authorization = req.get("authorization") || "";
    const [scheme, token] = authorization.split(" ");

    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({
            success: false,
            message: "Please sign in to continue"
        });
    }

    try {
        const claims = jwt.verify(token, secret);
        const customerId = Number(claims.customerId);
        if (!Number.isSafeInteger(customerId) || customerId <= 0) {
            throw new Error("Invalid customer token");
        }
        req.customerId = customerId;
        next();
    } catch (error) {
        res.status(401).json({
            success: false,
            message: "Your sign-in has expired. Please sign in again"
        });
    }
}

function requireCustomerOrAdmin(req, res, next) {
    if (isAdminRequest(req)) {
        return next();
    }
    return requireCustomer(req, res, next);
}

module.exports = { requireAdmin, requireCustomer, requireCustomerOrAdmin };
