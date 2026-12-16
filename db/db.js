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
                email_verified TINYINT(1) NOT NULL DEFAULT 0,
                manage_token_hash VARCHAR(64) NULL,
                recovery_code_hash VARCHAR(64) NULL,
                status ENUM('active', 'inactive', 'deleted') NOT NULL DEFAULT 'active',
                notify_on_scan TINYINT(1) NOT NULL DEFAULT 1,
                last_notified_at TIMESTAMP NULL,
                scan_count INT NOT NULL DEFAULT 0,
                owner_id INT NULL,
                is_guest TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (owner_id) REFERENCES accounts(id) ON DELETE SET NULL
            )
        `);

        // Migration check for users table columns
        await dbConnection.query(`ALTER TABLE users MODIFY COLUMN vehicle_number VARCHAR(100) NULL`);
        await addColumnIfNotExists(dbConnection, 'users', 'label', 'VARCHAR(255) NULL AFTER vehicle_number');
        await addColumnIfNotExists(dbConnection, 'users', 'email', 'VARCHAR(255) NULL AFTER phone3');
        const [evCol] = await dbConnection.query(`SHOW COLUMNS FROM \`users\` LIKE 'email_verified'`);
        if (evCol.length === 0) {
            await dbConnection.query(`ALTER TABLE \`users\` ADD COLUMN \`email_verified\` TINYINT(1) NOT NULL DEFAULT 0 AFTER \`email\``);
            await dbConnection.query(`UPDATE \`users\` SET email_verified = 1 WHERE email IS NOT NULL OR owner_id IS NOT NULL`);
            console.log('+ Migrated: Added column users.email_verified and backfilled existing records.');
        }
        await addColumnIfNotExists(dbConnection, 'users', 'manage_token_hash', 'VARCHAR(64) NULL AFTER email_verified');
        await addColumnIfNotExists(dbConnection, 'users', 'recovery_code_hash', 'VARCHAR(64) NULL AFTER manage_token_hash');
        await addColumnIfNotExists(dbConnection, 'users', 'status', "ENUM('active', 'inactive', 'deleted') NOT NULL DEFAULT 'active' AFTER recovery_code_hash");
        await addColumnIfNotExists(dbConnection, 'users', 'notify_on_scan', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER status');
        await addColumnIfNotExists(dbConnection, 'users', 'last_notified_at', 'TIMESTAMP NULL AFTER notify_on_scan');
        await addColumnIfNotExists(dbConnection, 'users', 'scan_count', 'INT NOT NULL DEFAULT 0 AFTER last_notified_at');
        await addColumnIfNotExists(dbConnection, 'users', 'owner_id', 'INT NULL AFTER scan_count');
        const [igCol] = await dbConnection.query(`SHOW COLUMNS FROM \`users\` LIKE 'is_guest'`);
        if (igCol.length === 0) {
            await dbConnection.query(`ALTER TABLE \`users\` ADD COLUMN \`is_guest\` TINYINT(1) NOT NULL DEFAULT 1 AFTER \`owner_id\``);
            await dbConnection.query(`UPDATE \`users\` SET is_guest = 0 WHERE owner_id IS NOT NULL`);
            console.log('+ Migrated: Added column users.is_guest and backfilled existing records.');
        }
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
        await addIndexIfNotExists(dbConnection, 'users', 'idx_guest_email_status', 'CREATE INDEX idx_guest_email_status ON users (email, is_guest, status)');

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

        // 9. Guest Email Verifications & Quota Lock table
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS guest_verifications (
                email VARCHAR(255) PRIMARY KEY,
                purpose VARCHAR(40) NOT NULL DEFAULT 'guest_qr',
                otp_hash VARCHAR(64) NULL,
                otp_expires_at DATETIME NULL,
                attempts INT NOT NULL DEFAULT 0,
                resend_count INT NOT NULL DEFAULT 0,
                last_sent_at DATETIME NULL,
                verified_at DATETIME NULL,
                verification_token_hash VARCHAR(64) NULL,
                token_expires_at DATETIME NULL,
                guest_qr_count INT NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_gv_token (verification_token_hash)
            )
        `);
        await addColumnIfNotExists(dbConnection, 'guest_verifications', 'purpose', "VARCHAR(40) NOT NULL DEFAULT 'guest_qr' AFTER email");
        const [gqcCol] = await dbConnection.query(`SHOW COLUMNS FROM \`guest_verifications\` LIKE 'guest_qr_count'`);
        if (gqcCol.length === 0) {
            await dbConnection.query(`ALTER TABLE \`guest_verifications\` ADD COLUMN \`guest_qr_count\` INT NOT NULL DEFAULT 0 AFTER \`token_expires_at\``);
            await dbConnection.query(`
                UPDATE guest_verifications gv
                SET guest_qr_count = (
                    SELECT COUNT(*) FROM users u
                    WHERE LOWER(u.email) = gv.email AND u.is_guest = 1
                )
            `);
            console.log('+ Migrated: Added column guest_verifications.guest_qr_count and backfilled existing counts.');
        }

        // 10. E-Commerce: Products & Quantity Packages
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS products (
                id INT AUTO_INCREMENT PRIMARY KEY,
                slug VARCHAR(100) UNIQUE NOT NULL,
                name VARCHAR(255) NOT NULL,
                description TEXT NOT NULL,
                image_url VARCHAR(500) NOT NULL,
                delivery_charge_paise INT NOT NULL DEFAULT 0,
                tax_rate_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS product_packages (
                id INT AUTO_INCREMENT PRIMARY KEY,
                product_id INT NOT NULL,
                name VARCHAR(120) NOT NULL,
                quantity INT NOT NULL,
                price_paise INT NOT NULL,
                badge_text VARCHAR(80) NULL,
                sort_order INT NOT NULL DEFAULT 1,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_pkg_product (product_id, is_active),
                FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
            )
        `);

        // Seed default Tagify QR Safety Stickers product & 2 packages if empty
        const [prodRows] = await dbConnection.query(`SELECT id FROM products WHERE slug = 'tagify-qr-safety-stickers' LIMIT 1`);
        let defaultProductId;
        if (prodRows.length === 0) {
            const [insProd] = await dbConnection.query(
                `INSERT INTO products (slug, name, description, image_url, delivery_charge_paise, tax_rate_percent, is_active)
                 VALUES (?, ?, ?, ?, 0, 0.00, 1)`,
                [
                    'tagify-qr-safety-stickers',
                    'Tagify QR Safety Stickers',
                    'Weatherproof, high-contrast physical Tagify QR safety stickers designed for vehicles, helmets, and daily gear. Ready to activate and link to your Tagify emergency profile.',
                    '/images/demo-vehicle.jpg'
                ]
            );
            defaultProductId = insProd.insertId;
            console.log('+ Seeded default product: Tagify QR Safety Stickers');
        } else {
            defaultProductId = prodRows[0].id;
        }

        const [pkgRows] = await dbConnection.query(`SELECT id FROM product_packages WHERE product_id = ? LIMIT 1`, [defaultProductId]);
        if (pkgRows.length === 0) {
            await dbConnection.query(
                `INSERT INTO product_packages (product_id, name, quantity, price_paise, badge_text, sort_order, is_active)
                 VALUES
                 (?, 'Starter Pack (10 Pieces)', 10, 12000, 'Popular', 1, 1),
                 (?, 'Value Pack (20 Pieces)', 20, 20000, 'Best Value', 2, 1)`,
                [defaultProductId, defaultProductId]
            );
            console.log('+ Seeded default packages: 10 Pieces (₹120) and 20 Pieces (₹200)');
        }

        // 11. Orders, Order Items, Shipping Addresses, Payments & Shipments
        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS orders (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_number VARCHAR(40) UNIQUE NOT NULL,
                account_id INT NULL,
                customer_name VARCHAR(255) NOT NULL,
                customer_mobile VARCHAR(20) NOT NULL,
                customer_email VARCHAR(255) NOT NULL,
                tracking_token_hash VARCHAR(64) NOT NULL,
                status ENUM('PENDING_PAYMENT','PAID','CONFIRMED','SHIPPED','OUT_FOR_DELIVERY','DELIVERED','CANCELLED','REFUNDED','PAYMENT_FAILED') NOT NULL DEFAULT 'PENDING_PAYMENT',
                payment_status ENUM('PENDING','PAID','FAILED','CANCELLED','REFUNDED') NOT NULL DEFAULT 'PENDING',
                subtotal_paise INT NOT NULL,
                delivery_paise INT NOT NULL DEFAULT 0,
                tax_paise INT NOT NULL DEFAULT 0,
                total_paise INT NOT NULL,
                currency VARCHAR(10) NOT NULL DEFAULT 'INR',
                email_notification_status ENUM('pending','sent','failed') NOT NULL DEFAULT 'pending',
                email_last_error TEXT NULL,
                paid_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_orders_account (account_id),
                INDEX idx_orders_status (status, payment_status),
                INDEX idx_orders_email (customer_email),
                INDEX idx_orders_mobile (customer_mobile),
                FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
            )
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS order_items (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT NOT NULL,
                product_id INT NOT NULL,
                package_id INT NOT NULL,
                product_name_snapshot VARCHAR(255) NOT NULL,
                package_name_snapshot VARCHAR(120) NOT NULL,
                quantity INT NOT NULL,
                unit_package_price_paise INT NOT NULL,
                line_total_paise INT NOT NULL,
                qr_token VARCHAR(64) NULL,
                qr_label_snapshot VARCHAR(255) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_oi_order (order_id),
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
            )
        `);
        await addColumnIfNotExists(dbConnection, 'order_items', 'qr_token', 'VARCHAR(64) NULL AFTER line_total_paise');
        await addColumnIfNotExists(dbConnection, 'order_items', 'qr_label_snapshot', 'VARCHAR(255) NULL AFTER qr_token');

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS shipping_addresses (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT UNIQUE NOT NULL,
                full_name VARCHAR(255) NOT NULL,
                mobile VARCHAR(20) NOT NULL,
                email VARCHAR(255) NOT NULL,
                house_building VARCHAR(255) NOT NULL,
                street_area VARCHAR(255) NOT NULL,
                landmark VARCHAR(255) NULL,
                city VARCHAR(120) NOT NULL,
                state VARCHAR(120) NOT NULL,
                pin_code VARCHAR(10) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
            )
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS payments (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT NOT NULL,
                gateway VARCHAR(40) NOT NULL DEFAULT 'razorpay',
                razorpay_order_id VARCHAR(100) UNIQUE NOT NULL,
                razorpay_payment_id VARCHAR(100) UNIQUE NULL,
                razorpay_signature VARCHAR(255) NULL,
                amount_paise INT NOT NULL,
                currency VARCHAR(10) NOT NULL DEFAULT 'INR',
                status ENUM('CREATED','CAPTURED','FAILED','CANCELLED','REFUNDED') NOT NULL DEFAULT 'CREATED',
                method VARCHAR(50) NULL,
                failure_reason VARCHAR(500) NULL,
                raw_event_id VARCHAR(120) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_pay_order (order_id),
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
            )
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS shipments (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT UNIQUE NOT NULL,
                courier_name VARCHAR(150) NULL,
                tracking_number VARCHAR(150) NULL,
                shipped_at DATETIME NULL,
                out_for_delivery_at DATETIME NULL,
                delivered_at DATETIME NULL,
                notes VARCHAR(500) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
            )
        `);

        await dbConnection.query(`
            UPDATE orders SET status = 'CONFIRMED' WHERE status = 'PROCESSING'
        `);
        await dbConnection.query(`
            UPDATE orders SET status = 'SHIPPED' WHERE status = 'SHIPPING'
        `);

        await dbConnection.query(`
            ALTER TABLE orders
            MODIFY COLUMN status ENUM('PENDING_PAYMENT','PAID','CONFIRMED','SHIPPED','OUT_FOR_DELIVERY','DELIVERED','CANCELLED','REFUNDED','PAYMENT_FAILED') NOT NULL DEFAULT 'PENDING_PAYMENT'
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS order_status_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT NOT NULL,
                status VARCHAR(40) NOT NULL,
                note VARCHAR(255) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_osh_order (order_id),
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
            )
        `);
        await dbConnection.query(`
            UPDATE order_status_history SET status = 'CONFIRMED' WHERE status = 'PROCESSING'
        `);
        await dbConnection.query(`
            UPDATE order_status_history SET status = 'SHIPPED' WHERE status = 'SHIPPING'
        `);

        await dbConnection.query(`
            CREATE TABLE IF NOT EXISTS order_notifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                order_id INT NOT NULL,
                notification_type VARCHAR(50) NOT NULL,
                recipient_email VARCHAR(255) NOT NULL,
                status ENUM('pending','sending','sent','failed') NOT NULL DEFAULT 'pending',
                last_error TEXT NULL,
                sent_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_order_notif (order_id, notification_type),
                FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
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
