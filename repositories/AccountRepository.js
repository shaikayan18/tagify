const db = require('../db/db');

/**
 * Data access layer for customer accounts (`accounts` table).
 * All queries are parameterized.
 */

async function create({ email, hashedPassword, name, verificationToken = null }) {
    const [result] = await db.pool.query(
        `INSERT INTO accounts (email, password, name, is_verified, verification_token)
         VALUES (?, ?, ?, 1, ?)`,
        [email.toLowerCase().trim(), hashedPassword, name || null, verificationToken]
    );
    return result.insertId;
}

async function findByEmail(email) {
    const [rows] = await db.pool.query(
        `SELECT id, email, password, name, is_verified, reset_token, reset_token_expires, created_at
         FROM accounts WHERE LOWER(email) = LOWER(?)`,
        [email.trim()]
    );
    return rows[0] || null;
}

async function findById(id) {
    const [rows] = await db.pool.query(
        `SELECT id, email, name, is_verified, created_at, updated_at
         FROM accounts WHERE id = ?`,
        [id]
    );
    return rows[0] || null;
}

async function findByIdWithPassword(id) {
    const [rows] = await db.pool.query(
        `SELECT id, email, password, name, is_verified, created_at
         FROM accounts WHERE id = ?`,
        [id]
    );
    return rows[0] || null;
}

async function updateProfile(id, { name, email }) {
    const [result] = await db.pool.query(
        `UPDATE accounts SET name = ?, email = ? WHERE id = ?`,
        [name, email.toLowerCase().trim(), id]
    );
    return result.affectedRows;
}

async function updatePassword(id, hashedPassword) {
    const [result] = await db.pool.query(
        `UPDATE accounts SET password = ? WHERE id = ?`,
        [hashedPassword, id]
    );
    return result.affectedRows;
}

async function setResetToken(email, token, expiresAt) {
    const [result] = await db.pool.query(
        `UPDATE accounts SET reset_token = ?, reset_token_expires = ? WHERE LOWER(email) = LOWER(?)`,
        [token, expiresAt, email.trim()]
    );
    return result.affectedRows;
}

async function findByResetToken(token) {
    const [rows] = await db.pool.query(
        `SELECT id, email, password, reset_token_expires
         FROM accounts WHERE reset_token = ? AND reset_token_expires > NOW()`,
        [token]
    );
    return rows[0] || null;
}

async function clearResetToken(id) {
    await db.pool.query(
        `UPDATE accounts SET reset_token = NULL, reset_token_expires = NULL WHERE id = ?`,
        [id]
    );
}

async function deleteById(id) {
    const [result] = await db.pool.query(
        `DELETE FROM accounts WHERE id = ?`,
        [id]
    );
    return result.affectedRows;
}

// ── Admin Functions ────────────────────────────────────────────────────────

async function findAll({ limit = 20, offset = 0, search } = {}) {
    let sql = `SELECT a.id, a.email, a.name, a.is_verified, a.created_at,
                      COUNT(u.id) AS qr_count
               FROM accounts a
               LEFT JOIN users u ON u.owner_id = a.id
               WHERE 1=1`;
    const params = [];

    if (search) {
        sql += ` AND (a.name LIKE ? OR a.email LIKE ?)`;
        const wild = `%${search}%`;
        params.push(wild, wild);
    }

    sql += ` GROUP BY a.id ORDER BY a.created_at DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));

    const [rows] = await db.pool.query(sql, params);
    return rows;
}

async function countAll({ search } = {}) {
    let sql = `SELECT COUNT(*) AS total FROM accounts WHERE 1=1`;
    const params = [];

    if (search) {
        sql += ` AND (name LIKE ? OR email LIKE ?)`;
        const wild = `%${search}%`;
        params.push(wild, wild);
    }

    const [rows] = await db.pool.query(sql, params);
    return rows[0].total;
}

module.exports = {
    create,
    findByEmail,
    findById,
    findByIdWithPassword,
    updateProfile,
    updatePassword,
    setResetToken,
    findByResetToken,
    clearResetToken,
    deleteById,
    findAll,
    countAll
};
