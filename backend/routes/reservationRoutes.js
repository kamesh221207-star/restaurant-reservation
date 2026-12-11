const express = require("express");
const { getPool, sendDatabaseNotConfigured, withTransaction } = require("../config/db");
const { requireAdmin, requireCustomer, requireCustomerOrAdmin } = require("../middleware/auth");
const { reservationCreateLimiter } = require("../middleware/rateLimiters");
const { isPositiveInteger, parseBookingDateTime, validateBooking } = require("../utils/bookingValidation");

const router = express.Router();

function validId(value) {
    const id = Number(value);
    return isPositiveInteger(id) ? id : null;
}

function parseAvailabilityQuery(query) {
    const guests = Number(query.guests);
    const startsAt = parseBookingDateTime(query.date, query.time);
    if (!startsAt || !isPositiveInteger(guests)) {
        return { error: "Provide a valid future date, time, and positive guest count" };
    }
    if (startsAt <= new Date()) {
        return { error: "Booking date and time must be in the future" };
    }
    return { guests, startsAt };
}

const requestedStart = "($1::date + $2::time)";
const reservationStart = "(r.booking_date + r.booking_time)";

async function findAvailableTables(executor, date, time, guests) {
    return executor.query(`
        SELECT t.table_id, t.table_number, t.capacity, t.table_status
        FROM restaurant_tables t
        WHERE t.table_status = 'Available'
          AND t.capacity >= $3
          AND NOT EXISTS (
              SELECT 1
              FROM reservations r
              WHERE r.table_id = t.table_id
                AND r.booking_status = 'Confirmed'
                AND r.booking_date >= $1::date - 1
                AND r.booking_date <= $1::date + 1
                AND ${reservationStart} < ${requestedStart} + INTERVAL '1 hour'
                AND ${reservationStart} + INTERVAL '1 hour' > ${requestedStart}
          )
        ORDER BY t.table_number
    `, [date, time, guests]);
}

router.get("/availability", async (req, res) => {
    const query = parseAvailabilityQuery(req.query);
    if (query.error) {
        return res.status(400).json({ success: false, message: query.error });
    }

    try {
        const pool = await getPool();
        const result = await findAvailableTables(
            pool, req.query.date, req.query.time, query.guests
        );
        return res.json({ success: true, tables: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not check table availability:", error);
        return res.status(500).json({ success: false, message: "Could not check table availability" });
    }
});

router.post("/", reservationCreateLimiter, requireCustomer, async (req, res) => {
    const input = req.body;
    const validationError = validateBooking(input);
    if (validationError) {
        return res.status(400).json({ success: false, message: validationError });
    }

    const customerId = Number(input.customer_id);
    const tableId = Number(input.table_id);
    if (customerId !== req.customerId) {
        return res.status(403).json({ success: false, message: "You can only book for your own account" });
    }

    try {
        const pool = await getPool();
        const outcome = await withTransaction(async client => {
            const customer = await client.query(
                "SELECT customer_id FROM customers WHERE customer_id = $1",
                [customerId]
            );
            if (!customer.rowCount) {
                return { status: 404, message: "Customer not found" };
            }

            const table = await client.query(`
                SELECT table_id, table_number, capacity, table_status
                FROM restaurant_tables
                WHERE table_id = $1
                FOR UPDATE
            `, [tableId]);
            if (!table.rowCount) {
                return { status: 404, message: "Table not found" };
            }

            const selectedTable = table.rows[0];
            if (selectedTable.table_status !== "Available") {
                return { status: 409, message: "This table is unavailable" };
            }
            if (input.guests > selectedTable.capacity) {
                return { status: 400, message: "Guest count exceeds table capacity" };
            }

            const conflict = await client.query(`
                SELECT r.reservation_id
                FROM reservations r
                WHERE r.table_id = $1
                  AND r.booking_status = 'Confirmed'
                  AND r.booking_date >= $2::date - 1
                  AND r.booking_date <= $2::date + 1
                  AND ${reservationStart} < ($2::date + $3::time) + INTERVAL '1 hour'
                  AND ${reservationStart} + INTERVAL '1 hour' > ($2::date + $3::time)
                LIMIT 1
            `, [tableId, input.booking_date, input.booking_time]);
            if (conflict.rowCount) {
                return { status: 409, message: "This table is already booked for that time" };
            }

            const inserted = await client.query(`
                INSERT INTO reservations
                    (customer_id, table_id, booking_date, booking_time, guests, booking_status)
                VALUES ($1, $2, $3, $4, $5, 'Confirmed')
                RETURNING reservation_id
            `, [customerId, tableId, input.booking_date, input.booking_time, input.guests]);
            return { reservationId: inserted.rows[0].reservation_id };
        }, pool);

        if (outcome.status) {
            return res.status(outcome.status).json({ success: false, message: outcome.message });
        }
        return res.status(201).json({
            success: true,
            message: "Table reserved successfully",
            reservation_id: outcome.reservationId
        });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not create reservation:", error);
        return res.status(500).json({ success: false, message: "Could not create reservation" });
    }
});

router.get("/customer/:customerId", requireCustomerOrAdmin, async (req, res) => {
    const customerId = validId(req.params.customerId);
    if (!customerId) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    if (req.customerId && req.customerId !== customerId) {
        return res.status(403).json({ success: false, message: "You can only view your own reservations" });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
                SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                    t.table_number, r.booking_date, r.booking_time, r.guests, r.booking_status
                FROM reservations r
                INNER JOIN customers c ON c.customer_id = r.customer_id
                INNER JOIN restaurant_tables t ON t.table_id = r.table_id
                WHERE r.customer_id = $1
                ORDER BY r.booking_date DESC, r.booking_time DESC
            `, [customerId]);
        return res.json({ success: true, reservations: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load reservation history:", error);
        return res.status(500).json({ success: false, message: "Could not load reservation history" });
    }
});

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.query(`
            SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                c.email AS customer_email, t.table_number, r.booking_date, r.booking_time,
                r.guests, r.booking_status
            FROM reservations r
            INNER JOIN customers c ON c.customer_id = r.customer_id
            INNER JOIN restaurant_tables t ON t.table_id = r.table_id
            ORDER BY r.booking_date DESC, r.booking_time DESC
        `);
        return res.json({ success: true, reservations: result.rows });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load reservations:", error);
        return res.status(500).json({ success: false, message: "Could not load reservations" });
    }
});

router.put("/:id", requireAdmin, async (req, res) => {
    const reservationId = validId(req.params.id);
    const validationError = validateBooking(req.body);
    if (!reservationId) {
        return res.status(400).json({ success: false, message: "Invalid reservation ID" });
    }
    if (validationError) {
        return res.status(400).json({ success: false, message: validationError });
    }

    const { customer_id, table_id, booking_date, booking_time, guests } = req.body;
    try {
        const pool = await getPool();
        const outcome = await withTransaction(async client => {
            const current = await client.query(`
                SELECT reservation_id, table_id, booking_status
                FROM reservations
                WHERE reservation_id = $1
                FOR UPDATE
            `, [reservationId]);
            if (!current.rowCount) {
                return { status: 404, message: "Reservation not found" };
            }
            if (current.rows[0].booking_status !== "Confirmed") {
                return { status: 409, message: "Only confirmed reservations can be updated" };
            }

            const tableIds = [...new Set([current.rows[0].table_id, Number(table_id)])]
                .sort((a, b) => a - b);
            const lockedTables = new Map();
            for (const id of tableIds) {
                const result = await client.query(`
                    SELECT table_id, capacity, table_status
                    FROM restaurant_tables
                    WHERE table_id = $1
                    FOR UPDATE
                `, [id]);
                if (result.rowCount) {
                    lockedTables.set(id, result.rows[0]);
                }
            }

            const customer = await client.query(
                "SELECT customer_id FROM customers WHERE customer_id = $1",
                [Number(customer_id)]
            );
            if (!customer.rowCount) {
                return { status: 404, message: "Customer not found" };
            }

            const table = lockedTables.get(Number(table_id));
            if (!table) {
                return { status: 404, message: "Table not found" };
            }
            if (table.table_status !== "Available") {
                return { status: 409, message: "This table is unavailable" };
            }
            if (guests > table.capacity) {
                return { status: 400, message: "Guest count exceeds table capacity" };
            }

            const conflict = await client.query(`
                SELECT r.reservation_id
                FROM reservations r
                WHERE r.table_id = $1
                  AND r.reservation_id <> $2
                  AND r.booking_status = 'Confirmed'
                  AND r.booking_date >= $3::date - 1
                  AND r.booking_date <= $3::date + 1
                  AND ${reservationStart} < ($3::date + $4::time) + INTERVAL '1 hour'
                  AND ${reservationStart} + INTERVAL '1 hour' > ($3::date + $4::time)
                LIMIT 1
            `, [Number(table_id), reservationId, booking_date, booking_time]);
            if (conflict.rowCount) {
                return { status: 409, message: "This table is already booked for that time" };
            }

            const updated = await client.query(`
                UPDATE reservations
                SET customer_id = $1, table_id = $2, booking_date = $3,
                    booking_time = $4, guests = $5
                WHERE reservation_id = $6
            `, [Number(customer_id), Number(table_id), booking_date, booking_time, guests, reservationId]);
            if (!updated.rowCount) {
                return { status: 404, message: "Reservation not found" };
            }
            return { updated: true };
        }, pool);
        if (outcome.status) {
            return res.status(outcome.status).json({ success: false, message: outcome.message });
        }
        return res.json({ success: true, message: "Reservation updated successfully" });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not update reservation:", error);
        return res.status(500).json({ success: false, message: "Could not update reservation" });
    }
});

router.get("/:id", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid reservation ID" });
    }
    try {
        const pool = await getPool();
        const result = await pool.query(`
                SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                    t.table_number, r.booking_date, r.booking_time, r.guests, r.booking_status
                FROM reservations r
                INNER JOIN customers c ON c.customer_id = r.customer_id
                INNER JOIN restaurant_tables t ON t.table_id = r.table_id
                WHERE r.reservation_id = $1
            `, [id]);
        if (!result.rows.length) {
            return res.status(404).json({ success: false, message: "Reservation not found" });
        }
        return res.json({ success: true, reservation: result.rows[0] });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not load reservation:", error);
        return res.status(500).json({ success: false, message: "Could not load reservation" });
    }
});

router.put("/:id/cancel", requireCustomerOrAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid reservation ID" });
    }

    try {
        const pool = await getPool();
        const result = await pool.query(`
            UPDATE reservations
            SET booking_status = 'Cancelled'
            WHERE reservation_id = $1
              AND booking_status = 'Confirmed'
              AND ($2::boolean OR customer_id = $3)
            RETURNING reservation_id
        `, [id, !req.customerId, req.customerId || 0]);

        if (!result.rowCount) {
            return res.status(404).json({
                success: false,
                message: "Confirmed reservation not found for this account"
            });
        }
        return res.json({ success: true, message: "Reservation cancelled successfully" });
    } catch (error) {
        if (sendDatabaseNotConfigured(res, error)) return;
        console.error("Could not cancel reservation:", error);
        return res.status(500).json({ success: false, message: "Could not cancel reservation" });
    }
});

module.exports = router;
