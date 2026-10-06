const db = require('../db/db');

/**
 * Data access layer for the `accounts` table (auth).
 * All DB queries for accounts live here — nowhere else.
 */

async function create({ email, hashedPassword, name }) {
    await db.pool.query(
        'INSERT INTO accounts (email, password, name) VALUES (?, ?, ?)',
        [email, hashedPassword, name || null]
    );
}

async function findByEmail(email) {
    const [rows] = await db.pool.query(
        'SELECT id, email, password, name FROM accounts WHERE email = ?',
        [email]
    );
    return rows[0] || null;
}

async function findById(id) {
    const [rows] = await db.pool.query(
        'SELECT id, email, name FROM accounts WHERE id = ?',
        [id]
    );
    return rows[0] || null;
}

module.exports = { create, findByEmail, findById };
