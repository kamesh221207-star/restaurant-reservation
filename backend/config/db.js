const { Pool } = require("pg");
const { parse } = require("pg-connection-string");

const DATABASE_NOT_CONFIGURED = "DATABASE_NOT_CONFIGURED";
const DATABASE_NOT_CONFIGURED_MESSAGE = "Database is not configured.";
let pool;

function getPool() {
    if (!process.env.DATABASE_URL) {
        const error = new Error(DATABASE_NOT_CONFIGURED_MESSAGE);
        error.code = DATABASE_NOT_CONFIGURED;
        throw error;
    }

    if (!pool) {
        const connectionConfig = parse(process.env.DATABASE_URL);
        const parsedSSL = connectionConfig.ssl && typeof connectionConfig.ssl === "object"
            ? connectionConfig.ssl
            : {};
        const ssl = connectionConfig.ssl === false
            ? false
            : {
                ...parsedSSL,
                rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== "false"
            };
        pool = new Pool({
            ...connectionConfig,
            ssl,
            max: 10,
            connectionTimeoutMillis: 10000,
            idleTimeoutMillis: 30000
        });
        pool.on("error", error => {
            console.error("Unexpected PostgreSQL pool error:", error.message);
        });
    }

    return pool;
}

function sendDatabaseNotConfigured(res, error) {
    if (error.code !== DATABASE_NOT_CONFIGURED) {
        return false;
    }

    res.status(503).json({
        success: false,
        message: DATABASE_NOT_CONFIGURED_MESSAGE
    });
    return true;
}

async function withTransaction(callback, transactionPool = getPool()) {
    const client = await transactionPool.connect();
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;
        const result = await callback(client);
        await client.query("COMMIT");
        transactionStarted = false;
        return result;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query("ROLLBACK");
            } catch (rollbackError) {
                console.error("Could not roll back PostgreSQL transaction:", rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function closePool() {
    if (pool) {
        const currentPool = pool;
        pool = null;
        await currentPool.end();
    }
}

module.exports = { closePool, getPool, sendDatabaseNotConfigured, withTransaction };
