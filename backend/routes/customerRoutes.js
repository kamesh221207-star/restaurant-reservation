const express = require("express");
const { getPool, sql } = require("../config/db");
const { requireAdmin, requireCustomerOrAdmin } = require("../middleware/auth");

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validCustomerDetails({ name, email, phone }) {
    return typeof name === "string" && name.trim().length > 0 && name.trim().length <= 100 &&
        typeof email === "string" && email.length <= 100 && emailPattern.test(email) &&
        typeof phone === "string" && phone.trim().length > 0 && phone.trim().length <= 15;
}

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
}

router.post("/", async (req, res) => {
    const { name, email, phone } = req.body;
    if (!validCustomerDetails({ name, email, phone })) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name, email, and phone number"
        });
    }

    try {
        const pool = await getPool();
        await pool.request()
            .input("name", sql.VarChar(100), name.trim())
            .input("email", sql.VarChar(100), email.trim())
            .input("phone", sql.VarChar(15), phone.trim())
            .query(`
                INSERT INTO Customers (name, email, phone)
                VALUES (@name, @email, @phone)
            `);

        return res.status(201).json({
            success: true,
            message: "Customer registered successfully"
        });
    } catch (error) {
        console.error("Could not register customer:", error);
        return res.status(500).json({ success: false, message: "Could not register customer" });
    }
});

router.get("/", requireAdmin, async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT customer_id, name, email, phone
            FROM Customers
            ORDER BY name
        `);
        return res.json({ success: true, customers: result.recordset });
    } catch (error) {
        console.error("Could not load customers:", error);
        return res.status(500).json({ success: false, message: "Could not load customers" });
    }
});

router.get("/:id", requireCustomerOrAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    if (req.customerId && req.customerId !== id) {
        return res.status(403).json({ success: false, message: "You can only view your own account" });
    }

    try {
        const pool = await getPool();
        const result = await pool.request()
            .input("id", sql.Int, id)
            .query(`
                SELECT customer_id, name, email, phone
                FROM Customers WHERE customer_id = @id
            `);
        if (!result.recordset.length) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, customer: result.recordset[0] });
    } catch (error) {
        console.error("Could not load customer:", error);
        return res.status(500).json({ success: false, message: "Could not load customer" });
    }
});

router.put("/:id", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }
    const { name, email, phone } = req.body;
    if (!validCustomerDetails({ name, email, phone })) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name, email, and phone number"
        });
    }

    try {
        const pool = await getPool();
        const result = await pool.request()
            .input("id", sql.Int, id)
            .input("name", sql.VarChar(100), name.trim())
            .input("email", sql.VarChar(100), email.trim())
            .input("phone", sql.VarChar(15), phone.trim())
            .query(`
                UPDATE Customers
                SET name = @name, email = @email, phone = @phone
                WHERE customer_id = @id
            `);
        if (!result.rowsAffected[0]) {
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        return res.json({ success: true, message: "Customer updated successfully" });
    } catch (error) {
        console.error("Could not update customer:", error);
        return res.status(500).json({ success: false, message: "Could not update customer" });
    }
});

router.delete("/:id", requireAdmin, async (req, res) => {
    const id = validId(req.params.id);
    if (!id) {
        return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }

    let transaction;
    try {
        const pool = await getPool();
        transaction = new sql.Transaction(pool);
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        await new sql.Request(transaction)
            .input("id", sql.Int, id)
            .query(`
                IF OBJECT_ID('dbo.CustomerAccounts', 'U') IS NOT NULL
                    EXEC sys.sp_executesql
                        N'DELETE FROM dbo.CustomerAccounts WHERE customer_id = @customerId',
                        N'@customerId INT',
                        @customerId = @id
            `);

        const result = await new sql.Request(transaction)
            .input("id", sql.Int, id)
            .query("DELETE FROM Customers WHERE customer_id = @id");
        if (!result.rowsAffected[0]) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: "Customer not found" });
        }
        await transaction.commit();
        return res.json({ success: true, message: "Customer deleted successfully" });
    } catch (error) {
        if (transaction && transaction._aborted !== true) {
            try {
                await transaction.rollback();
            } catch (rollbackError) {
                console.error("Could not roll back customer deletion:", rollbackError);
            }
        }
        console.error("Could not delete customer:", error);
        if (error.number === 547) {
            return res.status(409).json({
                success: false,
                message: "This customer has reservation records and cannot be deleted"
            });
        }
        return res.status(500).json({ success: false, message: "Could not delete customer" });
    }
});

module.exports = router;
