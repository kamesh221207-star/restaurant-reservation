const sql = require("mssql/msnodesqlv8");

const config = {
    server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
    database: process.env.DB_NAME || "RestaurantReservationDB",
    driver: process.env.DB_DRIVER || "ODBC Driver 18 for SQL Server",
    options: {
        trustedConnection: true,
        trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== "false",
        encrypt: process.env.DB_ENCRYPT === "true"
    }
};

let poolPromise;

function getPool() {
    if (!poolPromise) {
        poolPromise = sql.connect(config).catch(error => {
            poolPromise = null;
            throw error;
        });
    }

    return poolPromise;
}

module.exports = { sql, getPool };
