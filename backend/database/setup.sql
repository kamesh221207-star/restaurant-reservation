USE RestaurantReservationDB;
GO

IF OBJECT_ID('dbo.Customers', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Customers (
        customer_id INT IDENTITY(1,1) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) NOT NULL,
        phone VARCHAR(15) NOT NULL,
        password_hash VARCHAR(255) NULL
    );
END;
GO

IF OBJECT_ID('dbo.RestaurantTables', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RestaurantTables (
        table_id INT IDENTITY(1,1) PRIMARY KEY,
        table_number INT NOT NULL,
        capacity INT NOT NULL,
        table_status VARCHAR(20) NOT NULL CONSTRAINT DF_RestaurantTables_Status DEFAULT 'Available'
    );
END;
GO

IF OBJECT_ID('dbo.Reservations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Reservations (
        reservation_id INT IDENTITY(1,1) PRIMARY KEY,
        customer_id INT NOT NULL,
        table_id INT NOT NULL,
        booking_date DATE NOT NULL,
        booking_time TIME NOT NULL,
        guests INT NOT NULL,
        booking_status VARCHAR(20) NULL CONSTRAINT DF_Reservations_Status DEFAULT 'Confirmed',
        CONSTRAINT FK_Reservations_Customers FOREIGN KEY (customer_id)
            REFERENCES dbo.Customers(customer_id),
        CONSTRAINT FK_Reservations_RestaurantTables FOREIGN KEY (table_id)
            REFERENCES dbo.RestaurantTables(table_id)
    );
END;
GO

IF COL_LENGTH('dbo.Customers', 'password_hash') IS NULL
BEGIN
    ALTER TABLE dbo.Customers ADD password_hash VARCHAR(255) NULL;
END;
GO

IF OBJECT_ID('dbo.CustomerAccounts', 'U') IS NOT NULL
BEGIN
    EXEC sys.sp_executesql N'
        UPDATE c
        SET c.password_hash = a.password_hash
        FROM dbo.Customers c
        INNER JOIN dbo.CustomerAccounts a ON a.customer_id = c.customer_id
        WHERE c.password_hash IS NULL;
    ';
END;
GO

IF OBJECT_ID('dbo.ContactMessages', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ContactMessages (
        message_id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) NOT NULL,
        message VARCHAR(2000) NOT NULL,
        submitted_at DATETIME2 NOT NULL CONSTRAINT DF_ContactMessages_SubmittedAt DEFAULT SYSUTCDATETIME()
    );
END;
GO
