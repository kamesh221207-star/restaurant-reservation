function isPositiveInteger(value) {
    return Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function parseBookingDateTime(bookingDate, bookingTime) {
    if (typeof bookingDate !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
        return null;
    }

    if (typeof bookingTime !== "string" ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(bookingTime)) {
        return null;
    }

    const [year, month, day] = bookingDate.split("-").map(Number);
    const [hour, minute, second = "0"] = bookingTime.split(":");
    const seconds = Number(second);
    const date = new Date(year, month - 1, day, Number(hour), Number(minute), Math.floor(seconds));

    if (date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day ||
        date.getHours() !== Number(hour) ||
        date.getMinutes() !== Number(minute)) {
        return null;
    }

    return date;
}

function validateBooking({ customer_id, table_id, booking_date, booking_time, guests }) {
    if (!isPositiveInteger(Number(customer_id)) ||
        !isPositiveInteger(Number(table_id)) ||
        !isPositiveInteger(guests)) {
        return "Customer, table, and guest count must be positive whole numbers";
    }

    const startsAt = parseBookingDateTime(booking_date, booking_time);
    if (!startsAt) {
        return "Please provide a valid booking date and time";
    }

    if (startsAt <= new Date()) {
        return "Booking date and time must be in the future";
    }

    return null;
}

module.exports = { isPositiveInteger, parseBookingDateTime, validateBooking };
