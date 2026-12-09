const { Pool } = require("pg");
const { parse } = require("pg-connection-string");

let pool;

function getPool() {
    if (!process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL must be configured");
    }

    if (!pool) {
        const connectionConfig = parse(process.env.DATABASE_URL);
        const parsedSSL = connectionConfig.ssl && typeof connectionConfig.ssl === "object"
            ? connectionConfig.ssl
            : {};
        pool = new Pool({
            ...connectionConfig,
            ssl: {
                ...parsedSSL,
                rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== "false"
            },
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

module.exports = { closePool, getPool, withTransaction };
