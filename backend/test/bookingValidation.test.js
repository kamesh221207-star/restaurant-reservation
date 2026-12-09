const test = require("node:test");
const assert = require("node:assert/strict");
const {
    parseBookingDateTime,
    validateBooking
} = require("../utils/bookingValidation");

test("accepts a valid future booking", () => {
    assert.equal(validateBooking({
        customer_id: 1,
        table_id: 2,
        booking_date: "2099-06-15",
        booking_time: "18:30",
        guests: 4
    }), null);
});

test("rejects malformed or impossible booking dates and times", () => {
    assert.equal(parseBookingDateTime("2099-02-29", "18:30"), null);
    assert.equal(parseBookingDateTime("2099-06-15", "25:00"), null);
    assert.equal(parseBookingDateTime("2099-06-15", "18:30:30.5"), null);
    assert.equal(parseBookingDateTime("15-06-2099", "18:30"), null);
});

test("rejects past reservations and invalid positive integer fields", () => {
    assert.match(validateBooking({
        customer_id: 1,
        table_id: 2,
        booking_date: "2000-01-01",
        booking_time: "12:00",
        guests: 2
    }), /future/);

    assert.match(validateBooking({
        customer_id: 0,
        table_id: 2,
        booking_date: "2099-06-15",
        booking_time: "18:30",
        guests: 2
    }), /positive whole numbers/);

    assert.match(validateBooking({
        customer_id: 2147483648,
        table_id: 2,
        booking_date: "2099-06-15",
        booking_time: "18:30",
        guests: 2
    }), /positive whole numbers/);
});
