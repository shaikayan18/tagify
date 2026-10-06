const db = require('../db/db');

/**
 * Data access layer for the `users` table (QR tags).
 * All DB queries for users live here — nowhere else.
 */

async function create({ token, name, vehicle_number, phone1, phone2, phone3, owner_id }) {
    await db.pool.query(
        'INSERT INTO users (token, name, vehicle_number, phone1, phone2, phone3, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [token, name, vehicle_number || null, phone1, phone2 || null, phone3 || null, owner_id || null]
    );
}

async function findByToken(token) {
    const [rows] = await db.pool.query(
        'SELECT name, vehicle_number, phone1, phone2, phone3 FROM users WHERE token = ?',
        [token]
    );
    return rows[0] || null;
}

async function findByOwner(ownerId) {
    const [rows] = await db.pool.query(
        'SELECT id, token, name, vehicle_number, created_at FROM users WHERE owner_id = ? ORDER BY created_at DESC',
        [ownerId]
    );
    return rows;
}

async function deleteByTokenAndOwner(token, ownerId) {
    const [result] = await db.pool.query(
        'DELETE FROM users WHERE token = ? AND owner_id = ?',
        [token, ownerId]
    );
    return result.affectedRows;
}

module.exports = { create, findByToken, findByOwner, deleteByTokenAndOwner };
