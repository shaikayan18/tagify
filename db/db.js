const mysql = require('mysql2/promise');
require('dotenv').config();

// ── Validate DB_NAME to prevent SQL injection via env var ──────────────────
const dbName = process.env.DB_NAME || 'qr_emergency_db';
if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
    throw new Error(`Invalid DB_NAME "${dbName}" — only alphanumeric and underscores allowed`);
}

const dbConfig = {
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    port: process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 3306,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    ...(process.env.DB_SSL === 'true' && {
        ssl: {
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true,
        },
    }),
};

let pool = null;

async function initDB() {
    try {
        console.log('--- Database Initialization ---');
        console.log(`Connecting to: ${dbConfig.host}:${dbConfig.port}`);

        // 1. Attempt to verify/create database (works on local MySQL; caught gracefully on cloud DBs)
        try {
            const connection = await mysql.createConnection({
                host: dbConfig.host,
                user: dbConfig.user,
                password: dbConfig.password,
                port: dbConfig.port,
                ...(dbConfig.ssl && { ssl: dbConfig.ssl }),
            });

            await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
            await connection.end();
            console.log(`✅ Step 1: Database "${dbName}" verified.`);
        } catch (dbErr) {
            console.log(`ℹ️ Note: Database verification skipped (${dbErr.code || dbErr.message}). Connecting to "${dbName}" directly.`);
        }

        // 2. Initialize the permanent connection pool
        pool = mysql.createPool({
            ...dbConfig,
            database: dbName
        });

        // 3. Create tables
        const dbConnection = await pool.getConnection();

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS accounts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                name VARCHAR(255),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                token VARCHAR(64) UNIQUE NOT NULL,
                name VARCHAR(255) NOT NULL,
                vehicle_number VARCHAR(100) NULL,
                phone1 VARCHAR(20) NOT NULL,
                phone2 VARCHAR(20),
                phone3 VARCHAR(20),
                owner_id INT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE CASCADE
            )
        `);

        // Migration: Make vehicle_number NULLABLE if it already exists
        await dbConnection.query(`ALTER TABLE users MODIFY COLUMN vehicle_number VARCHAR(100) NULL`);

        // Check if owner_id column exists, if not add it
        const [columns] = await dbConnection.query(`SHOW COLUMNS FROM users LIKE 'owner_id'`);
        if (columns.length === 0) {
            await dbConnection.query(`ALTER TABLE users ADD COLUMN owner_id INT NULL AFTER phone3`);
            await dbConnection.query(`ALTER TABLE users ADD CONSTRAINT fk_owner FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE CASCADE`);
        }

        dbConnection.release();
        console.log("✅ Step 2: Database schema updated. Initialization complete.");
        console.log('-------------------------------');
    } catch (err) {
        console.error("❌ CRITICAL: Database initialization failed.");
        console.error("Error Code:", err.code);
        // Only log detailed SQL errors in development
        if (process.env.NODE_ENV !== 'production') {
            console.error("Error Message:", err.sqlMessage || err.message);
        }
        throw err;
    }
}

module.exports = {
    get pool() {
        if (!pool) {
            throw new Error("Database pool has not been initialized. Call initDB() first.");
        }
        return pool;
    },
    initDB
};
