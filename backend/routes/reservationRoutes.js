const express = require("express");
const { getPool, sql } = require("../config/db");
const { requireAdmin, requireCustomer, requireCustomerOrAdmin } = require("../middleware/auth");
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

function bindAvailability(request, date, time, guests) {
    return request
        .input("booking_date", sql.Date, date)
        .input("booking_time", sql.Time, time)
        .input("guests", sql.Int, guests);
}

const requestedStart = `
    DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00:00' AS TIME), @booking_time),
        CAST(@booking_date AS DATETIME2))
`;
const reservationStart = `
    DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00:00' AS TIME), r.booking_time),
        CAST(r.booking_date AS DATETIME2))
`;

async function findAvailableTables(request, date, time, guests) {
    return bindAvailability(request, date, time, guests).query(`
        SELECT t.table_id, t.table_number, t.capacity, t.table_status
        FROM RestaurantTables t
        WHERE t.table_status = 'Available'
          AND t.capacity >= @guests
          AND NOT EXISTS (
              SELECT 1
              FROM Reservations r
              WHERE r.table_id = t.table_id
                AND r.booking_status = 'Confirmed'
                AND r.booking_date >= DATEADD(DAY, -1, @booking_date)
                AND r.booking_date <= DATEADD(DAY, 1, @booking_date)
                AND ${reservationStart} < DATEADD(HOUR, 1, ${requestedStart})
                AND DATEADD(HOUR, 1, ${reservationStart}) > ${requestedStart}
          )
        ORDER BY t.table_number
    `);
}

router.get("/availability", async (req, res) => {
    const query = parseAvailabilityQuery(req.query);
    if (query.error) {
        return res.status(400).json({ success: false, message: query.error });
    }

    try {
        const pool = await getPool();
        const result = await findAvailableTables(
            pool.request(), req.query.date, req.query.time, query.guests
        );
        return res.json({ success: true, tables: result.recordset });
    } catch (error) {
        console.error("Could not check table availability:", error);
        return res.status(500).json({ success: false, message: "Could not check table availability" });
    }
});

router.post("/", requireCustomer, async (req, res) => {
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

    let transaction;
    try {
        const pool = await getPool();
        transaction = new sql.Transaction(pool);
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

        const customer = await new sql.Request(transaction)
            .input("customerId", sql.Int, customerId)
            .query("SELECT customer_id FROM Customers WHERE customer_id = @customerId");

        if (!customer.recordset.length) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Customer not found" });
        }

        const table = await new sql.Request(transaction)
            .input("tableId", sql.Int, tableId)
            .query(`
                SELECT table_id, table_number, capacity, table_status
                FROM RestaurantTables WITH (UPDLOCK, HOLDLOCK)
                WHERE table_id = @tableId
            `);

        if (!table.recordset.length) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Table not found" });
        }

        const selectedTable = table.recordset[0];
        if (selectedTable.table_status !== "Available") {
            await transaction.rollback();
            return res.status(409).json({ success: false, message: "This table is unavailable" });
        }

        if (input.guests > selectedTable.capacity) {
            await transaction.rollback();
            return res.status(400).json({ success: false, message: "Guest count exceeds table capacity" });
        }

        const conflict = await new sql.Request(transaction)
            .input("tableId", sql.Int, tableId)
            .input("booking_date", sql.Date, input.booking_date)
            .input("booking_time", sql.Time, input.booking_time)
            .query(`
                SELECT TOP 1 r.reservation_id
                FROM Reservations r WITH (UPDLOCK, HOLDLOCK)
                WHERE r.table_id = @tableId
                  AND r.booking_status = 'Confirmed'
                  AND r.booking_date >= DATEADD(DAY, -1, @booking_date)
                  AND r.booking_date <= DATEADD(DAY, 1, @booking_date)
                  AND ${reservationStart} < DATEADD(HOUR, 1, ${requestedStart})
                  AND DATEADD(HOUR, 1, ${reservationStart}) > ${requestedStart}
            `);

        if (conflict.recordset.length) {
            await transaction.rollback();
            return res.status(409).json({ success: false, message: "This table is already booked for that time" });
        }

        const inserted = await new sql.Request(transaction)
            .input("customerId", sql.Int, customerId)
            .input("tableId", sql.Int, tableId)
            .input("booking_date", sql.Date, input.booking_date)
            .input("booking_time", sql.Time, input.booking_time)
            .input("guests", sql.Int, input.guests)
            .query(`
                INSERT INTO Reservations
                    (customer_id, table_id, booking_date, booking_time, guests, booking_status)
                OUTPUT INSERTED.reservation_id
                VALUES (@customerId, @tableId, @booking_date, @booking_time, @guests, 'Confirmed')
            `);

        await transaction.commit();
        return res.status(201).json({
            success: true,
            message: "Table reserved successfully",
            reservation_id: inserted.recordset[0].reservation_id
        });
    } catch (error) {
        if (transaction && transaction._aborted !== true) {
            try {
                await transaction.rollback();
            } catch (rollbackError) {
                console.error("Could not roll back reservation transaction:", rollbackError);
            }
        }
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
        const result = await pool.request()
            .input("customerId", sql.Int, customerId)
            .query(`
                SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                    t.table_number, r.booking_date, r.booking_time, r.guests, r.booking_status
                FROM Reservations r
                INNER JOIN Customers c ON c.customer_id = r.customer_id
                INNER JOIN RestaurantTables t ON t.table_id = r.table_id
                WHERE r.customer_id = @customerId
                ORDER BY r.booking_date DESC, r.booking_time DESC
            `);
        return res.json({ success: true, reservations: result.recordset });
    } catch (error) {
        console.error("Could not load reservation history:", error);
        return res.status(500).json({ success: false, message: "Could not load reservation history" });
    }
});

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                c.email AS customer_email, t.table_number, r.booking_date, r.booking_time,
                r.guests, r.booking_status
            FROM Reservations r
            INNER JOIN Customers c ON c.customer_id = r.customer_id
            INNER JOIN RestaurantTables t ON t.table_id = r.table_id
            ORDER BY r.booking_date DESC, r.booking_time DESC
        `);
        return res.json({ success: true, reservations: result.recordset });
    } catch (error) {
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
    let transaction;
    try {
        const pool = await getPool();
        transaction = new sql.Transaction(pool);
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

        const current = await new sql.Request(transaction)
            .input("reservationId", sql.Int, reservationId)
            .query(`
                SELECT reservation_id, table_id, booking_status
                FROM Reservations WITH (UPDLOCK, HOLDLOCK)
                WHERE reservation_id = @reservationId
            `);
        if (!current.recordset.length) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Reservation not found" });
        }
        if (current.recordset[0].booking_status !== "Confirmed") {
            await transaction.rollback();
            return res.status(409).json({ success: false, message: "Only confirmed reservations can be updated" });
        }

        const tableIds = [...new Set([current.recordset[0].table_id, Number(table_id)])].sort((a, b) => a - b);
        const lockedTables = new Map();
        for (const id of tableIds) {
            const result = await new sql.Request(transaction)
                .input("tableId", sql.Int, id)
                .query(`
                    SELECT table_id, capacity, table_status
                    FROM RestaurantTables WITH (UPDLOCK, HOLDLOCK)
                    WHERE table_id = @tableId
                `);
            if (result.recordset.length) {
                lockedTables.set(id, result.recordset[0]);
            }
        }

        const customer = await new sql.Request(transaction)
            .input("customerId", sql.Int, Number(customer_id))
            .query("SELECT customer_id FROM Customers WHERE customer_id = @customerId");
        if (!customer.recordset.length) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Customer not found" });
        }

        const table = lockedTables.get(Number(table_id));
        if (!table) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Table not found" });
        }
        if (table.table_status !== "Available") {
            await transaction.rollback();
            return res.status(409).json({ success: false, message: "This table is unavailable" });
        }
        if (guests > table.capacity) {
            await transaction.rollback();
            return res.status(400).json({ success: false, message: "Guest count exceeds table capacity" });
        }

        const conflict = await new sql.Request(transaction)
            .input("tableId", sql.Int, Number(table_id))
            .input("reservationId", sql.Int, reservationId)
            .input("booking_date", sql.Date, booking_date)
            .input("booking_time", sql.Time, booking_time)
            .query(`
                SELECT TOP 1 r.reservation_id
                FROM Reservations r WITH (UPDLOCK, HOLDLOCK)
                WHERE r.table_id = @tableId
                  AND r.reservation_id <> @reservationId
                  AND r.booking_status = 'Confirmed'
                  AND r.booking_date >= DATEADD(DAY, -1, @booking_date)
                  AND r.booking_date <= DATEADD(DAY, 1, @booking_date)
                  AND ${reservationStart} < DATEADD(HOUR, 1, ${requestedStart})
                  AND DATEADD(HOUR, 1, ${reservationStart}) > ${requestedStart}
            `);
        if (conflict.recordset.length) {
            await transaction.rollback();
            return res.status(409).json({ success: false, message: "This table is already booked for that time" });
        }

        await new sql.Request(transaction)
            .input("reservationId", sql.Int, reservationId)
            .input("customerId", sql.Int, Number(customer_id))
            .input("tableId", sql.Int, Number(table_id))
            .input("booking_date", sql.Date, booking_date)
            .input("booking_time", sql.Time, booking_time)
            .input("guests", sql.Int, guests)
            .query(`
                UPDATE Reservations
                SET customer_id = @customerId, table_id = @tableId,
                    booking_date = @booking_date, booking_time = @booking_time, guests = @guests
                WHERE reservation_id = @reservationId
            `);
        await transaction.commit();
        return res.json({ success: true, message: "Reservation updated successfully" });
    } catch (error) {
        if (transaction && transaction._aborted !== true) {
            try {
                await transaction.rollback();
            } catch (rollbackError) {
                console.error("Could not roll back reservation update:", rollbackError);
            }
        }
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
        const result = await pool.request()
            .input("id", sql.Int, id)
            .query(`
                SELECT r.reservation_id, r.customer_id, r.table_id, c.name AS customer_name,
                    t.table_number, r.booking_date, r.booking_time, r.guests, r.booking_status
                FROM Reservations r
                INNER JOIN Customers c ON c.customer_id = r.customer_id
                INNER JOIN RestaurantTables t ON t.table_id = r.table_id
                WHERE r.reservation_id = @id
            `);
        if (!result.recordset.length) {
            return res.status(404).json({ success: false, message: "Reservation not found" });
        }
        return res.json({ success: true, reservation: result.recordset[0] });
    } catch (error) {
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
        const result = await pool.request()
            .input("id", sql.Int, id)
            .input("customerId", sql.Int, req.customerId || 0)
            .input("isAdmin", sql.Bit, req.customerId ? 0 : 1)
            .query(`
                UPDATE Reservations
                SET booking_status = 'Cancelled'
                WHERE reservation_id = @id
                  AND booking_status = 'Confirmed'
                  AND (@isAdmin = 1 OR customer_id = @customerId)
            `);

        if (!result.rowsAffected[0]) {
            return res.status(404).json({
                success: false,
                message: "Confirmed reservation not found for this account"
            });
        }
        return res.json({ success: true, message: "Reservation cancelled successfully" });
    } catch (error) {
        console.error("Could not cancel reservation:", error);
        return res.status(500).json({ success: false, message: "Could not cancel reservation" });
    }
});

module.exports = router;
