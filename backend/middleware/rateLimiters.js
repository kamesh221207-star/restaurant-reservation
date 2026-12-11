const { rateLimit } = require("express-rate-limit");

function createRateLimiter({ windowMs, limit }) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler(req, res) {
            return res.status(429).json({
                success: false,
                message: "Too many requests. Please try again later."
            });
        }
    });
}

module.exports = {
    authLoginLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10 }),
    authRegisterLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, limit: 5 }),
    contactLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, limit: 5 }),
    customerCreateLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, limit: 5 }),
    reservationCreateLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, limit: 10 })
};
