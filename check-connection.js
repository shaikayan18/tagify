const mysql = require('mysql2/promise');
require('dotenv').config();

async function checkConnection() {
    console.log('--- Connection Diagnostic Tool ---');
    console.log('1. Checking Environment Variables...');
    console.log('DB_HOST:', process.env.DB_HOST || 'Not set (using default: 127.0.0.1)');
    console.log('DB_USER:', process.env.DB_USER || 'Not set (using default: root)');
    console.log('DB_NAME:', process.env.DB_NAME || 'Not set (using default: qr_emergency_db)');
    console.log('PORT:', process.env.PORT || 'Not set (using default: 3000)');

    const config = {
        host: process.env.DB_HOST || '127.0.0.1',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        port: 3306
    };

    console.log('\n2. Attempting to connect to MySQL...');
    let connection;
    try {
        connection = await mysql.createConnection(config);
        console.log('✅ Port check: Successfully connected to MySQL server.');

        console.log('\n3. Checking for database...');
        const [rows] = await connection.query(`SHOW DATABASES LIKE ?`, [process.env.DB_NAME || 'qr_emergency_db']);
        if (rows.length > 0) {
            console.log(`✅ Database "${process.env.DB_NAME || 'qr_emergency_db'}" exists.`);
        } else {
            console.log(`❌ Database "${process.env.DB_NAME || 'qr_emergency_db'}" DOES NOT exist.`);
            console.log('The server will attempt to create it on startup.');
        }

        await connection.end();
        console.log('\n✅ Diagnostic complete: Connection logic is sound.');
    } catch (err) {
        console.error('\n❌ Connection Error:');
        console.error('Code:', err.code);
        console.error('Message:', err.sqlMessage || err.message);

        if (err.code === 'ECONNREFUSED') {
            console.log('\nSUGGESTION: MySQL is not running on 127.0.0.1:3306. Please start XAMPP/MySQL.');
        } else if (err.code === 'ER_ACCESS_DENIED_ERROR') {
            console.log('\nSUGGESTION: Incorrect DB_USER or DB_PASSWORD in .env.');
        }
    }
}

checkConnection();
