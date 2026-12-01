const mysql = require('mysql2/promise');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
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

// Permanent connection pool
const pool = mysql.createPool({
    ...dbConfig,
    database: dbName
});

async function addColumnIfNotExists(connection, table, column, definition) {
    const [rows] = await connection.query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
    if (rows.length === 0) {
        await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        console.log(`+ Migrated: Added column ${table}.${column}`);
    }
}

async function addIndexIfNotExists(connection, table, indexName, createIndexSql) {
    const [rows] = await connection.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [indexName]);
    if (rows.length === 0) {
        try {
            await connection.query(createIndexSql);
            console.log(`+ Added index ${indexName} to ${table}`);
        } catch (idxErr) {
            console.log(`ℹ️ Index note for ${indexName}: ${idxErr.message}`);
        }
    }
}

async function initDB() {
    try {
        console.log('--- Database Initialization ---');
        console.log(`Connecting to: ${dbConfig.host}:${dbConfig.port}`);

        // 1. Attempt to verify/create database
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

        const dbConnection = await pool.getConnection();

        // 2. Accounts table (Customer Accounts)
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS accounts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                name VARCHAR(255),
                is_verified TINYINT(1) DEFAULT 1,
                verification_token VARCHAR(64) NULL,
                reset_token VARCHAR(64) NULL,
                reset_token_expires DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);

        // Migration check for accounts columns
        await addColumnIfNotExists(dbConnection, 'accounts', 'is_verified', 'TINYINT(1) DEFAULT 1 AFTER name');
        await addColumnIfNotExists(dbConnection, 'accounts', 'verification_token', 'VARCHAR(64) NULL AFTER is_verified');
        await addColumnIfNotExists(dbConnection, 'accounts', 'reset_token', 'VARCHAR(64) NULL AFTER verification_token');
        await addColumnIfNotExists(dbConnection, 'accounts', 'reset_token_expires', 'DATETIME NULL AFTER reset_token');
        await addColumnIfNotExists(dbConnection, 'accounts', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at');
        await addIndexIfNotExists(dbConnection, 'accounts', 'idx_acc_reset', 'CREATE INDEX idx_acc_reset ON accounts (reset_token)');

        // 3. Users table (QR Profiles: Guest & Account-Owned)
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                token VARCHAR(64) UNIQUE NOT NULL,
                name VARCHAR(255) NOT NULL,
                vehicle_number VARCHAR(100) NULL,
                label VARCHAR(255) NULL,
                phone1 VARCHAR(20) NOT NULL,
                phone2 VARCHAR(20) NULL,
                phone3 VARCHAR(20) NULL,
                email VARCHAR(255) NULL,
                manage_token_hash VARCHAR(64) NULL,
                recovery_code_hash VARCHAR(64) NULL,
                status ENUM('active', 'inactive', 'deleted') NOT NULL DEFAULT 'active',
                notify_on_scan TINYINT(1) NOT NULL DEFAULT 1,
                last_notified_at TIMESTAMP NULL,
                scan_count INT NOT NULL DEFAULT 0,
                owner_id INT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE SET NULL
            )
        `);

        // Migration check for users table columns
        await dbConnection.query(`ALTER TABLE users MODIFY COLUMN vehicle_number VARCHAR(100) NULL`);
        await addColumnIfNotExists(dbConnection, 'users', 'label', 'VARCHAR(255) NULL AFTER vehicle_number');
        await addColumnIfNotExists(dbConnection, 'users', 'email', 'VARCHAR(255) NULL AFTER phone3');
        await addColumnIfNotExists(dbConnection, 'users', 'manage_token_hash', 'VARCHAR(64) NULL AFTER email');
        await addColumnIfNotExists(dbConnection, 'users', 'recovery_code_hash', 'VARCHAR(64) NULL AFTER manage_token_hash');
        await addColumnIfNotExists(dbConnection, 'users', 'status', "ENUM('active', 'inactive', 'deleted') NOT NULL DEFAULT 'active' AFTER recovery_code_hash");
        await addColumnIfNotExists(dbConnection, 'users', 'notify_on_scan', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER status');
        await addColumnIfNotExists(dbConnection, 'users', 'last_notified_at', 'TIMESTAMP NULL AFTER notify_on_scan');
        await addColumnIfNotExists(dbConnection, 'users', 'scan_count', 'INT NOT NULL DEFAULT 0 AFTER last_notified_at');
        await addColumnIfNotExists(dbConnection, 'users', 'owner_id', 'INT NULL AFTER scan_count');
        await addColumnIfNotExists(dbConnection, 'users', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at');

        // Backfill manage_token_hash for legacy records without one
        const [unhashedRows] = await dbConnection.query(`SELECT id FROM users WHERE manage_token_hash IS NULL OR manage_token_hash = ''`);
        for (const row of unhashedRows) {
            const tempToken = crypto.randomBytes(32).toString('hex');
            const hash = crypto.createHash('sha256').update(tempToken).digest('hex');
            await dbConnection.query(`UPDATE users SET manage_token_hash = ? WHERE id = ?`, [hash, row.id]);
        }
        if (unhashedRows.length > 0) {
            console.log(`+ Backfilled manage_token_hash for ${unhashedRows.length} existing records.`);
        }

        // Add indices on users
        await addIndexIfNotExists(dbConnection, 'users', 'idx_manage_hash', 'CREATE INDEX idx_manage_hash ON users (manage_token_hash)');
        await addIndexIfNotExists(dbConnection, 'users', 'idx_status', 'CREATE INDEX idx_status ON users (status)');
        await addIndexIfNotExists(dbConnection, 'users', 'idx_email', 'CREATE INDEX idx_email ON users (email)');
        await addIndexIfNotExists(dbConnection, 'users', 'idx_owner_id', 'CREATE INDEX idx_owner_id ON users (owner_id)');

        // Ensure users.owner_id foreign key uses ON DELETE SET NULL
        const [fkRows] = await dbConnection.query(
            `SELECT rc.CONSTRAINT_NAME, rc.DELETE_RULE
             FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS rc
             WHERE rc.CONSTRAINT_SCHEMA = ? AND rc.TABLE_NAME = 'users' AND rc.REFERENCED_TABLE_NAME = 'accounts'`,
            [dbName]
        );
        for (const fk of fkRows) {
            if (fk.DELETE_RULE !== 'SET NULL') {
                await dbConnection.query(`ALTER TABLE users DROP FOREIGN KEY \`${fk.CONSTRAINT_NAME}\``);
                await dbConnection.query(
                    `ALTER TABLE users ADD CONSTRAINT fk_users_owner FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE SET NULL`
                );
            }
        }

        // 4. QR Claims & Ownership Transfer History Table
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS qr_claims (
                id INT AUTO_INCREMENT PRIMARY KEY,
                qr_id INT NOT NULL,
                account_id INT NOT NULL,
                claimed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                method VARCHAR(50) DEFAULT 'management_token',
                INDEX idx_claim_qr (qr_id),
                INDEX idx_claim_account (account_id),
                FOREIGN KEY (qr_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
            )
        `);

        // 5. Scan Analytics table
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS scan_analytics (
                id INT AUTO_INCREMENT PRIMARY KEY,
                qr_id INT NOT NULL,
                token VARCHAR(64) NOT NULL,
                device_category VARCHAR(50) NOT NULL DEFAULT 'Mobile',
                user_agent VARCHAR(500) NULL,
                scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_qr_id (qr_id),
                INDEX idx_scan_token (token),
                INDEX idx_scanned_at (scanned_at),
                FOREIGN KEY (qr_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        // 6. Reports table (Abuse / Misuse)
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS reports (
                id INT AUTO_INCREMENT PRIMARY KEY,
                qr_token VARCHAR(64) NOT NULL,
                reason VARCHAR(255) NOT NULL,
                details TEXT NULL,
                status ENUM('pending', 'reviewed', 'dismissed', 'actioned') DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_report_token (qr_token),
                INDEX idx_report_status (status)
            )
        `);

        // 7. Admins table
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS admins (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(100) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(50) DEFAULT 'admin',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Seed default admin account if table is empty
        const [adminRows] = await dbConnection.query(`SELECT id FROM admins LIMIT 1`);
        if (adminRows.length === 0) {
            const adminUser = process.env.ADMIN_USERNAME || 'admin';
            const adminPass = process.env.ADMIN_PASSWORD || 'admin@tagify2026';
            const hashed = await bcrypt.hash(adminPass, 12);
            await dbConnection.query(
                `INSERT INTO admins (username, password, role) VALUES (?, ?, ?)`,
                [adminUser, hashed, 'superadmin']
            );
            console.log(`+ Seeded default administrator account: "${adminUser}"`);
        }

        // 8. Platform Logs table
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS platform_logs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                level VARCHAR(20) NOT NULL DEFAULT 'info',
                message TEXT NOT NULL,
                context TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_log_level (level),
                INDEX idx_log_created (created_at)
            )
        `);

        dbConnection.release();
        console.log("✅ Database schema initialized and all migrations completed.");
        console.log('-------------------------------');
    } catch (err) {
        console.error("❌ CRITICAL: Database initialization failed.");
        console.error("Error Code:", err.code);
        if (process.env.NODE_ENV !== 'production') {
            console.error("Error Message:", err.sqlMessage || err.message);
        }
        throw err;
    }
}

module.exports = {
    pool,
    initDB
};
