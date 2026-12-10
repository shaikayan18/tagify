const db = require('../db/db');

/**
 * Data access layer for user-submitted misuse / abuse reports.
 */

async function create({ qr_token, reason, details }) {
    const [result] = await db.pool.query(
        `INSERT INTO reports (qr_token, reason, details, status) VALUES (?, ?, ?, 'pending')`,
        [qr_token, reason, details || null]
    );
    return result.insertId;
}

async function findAll({ status, limit = 20, offset = 0 } = {}) {
    let sql = `SELECT r.id, r.qr_token, r.reason, r.details, r.status, r.created_at,
                      u.name AS owner_name, u.vehicle_number, u.status AS qr_status
               FROM reports r
               LEFT JOIN users u ON r.qr_token = u.token
               WHERE 1=1`;
    const params = [];

    if (status) {
        sql += ` AND r.status = ?`;
        params.push(status);
    }

    sql += ` ORDER BY r.created_at DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));

    const [rows] = await db.pool.query(sql, params);
    return rows;
}

async function countAll({ status } = {}) {
    let sql = `SELECT COUNT(*) AS total FROM reports WHERE 1=1`;
    const params = [];
    if (status) {
        sql += ` AND status = ?`;
        params.push(status);
    }
    const [rows] = await db.pool.query(sql, params);
    return rows[0].total;
}

async function updateStatus(id, status) {
    const [result] = await db.pool.query(
        `UPDATE reports SET status = ? WHERE id = ?`,
        [status, id]
    );
    return result.affectedRows;
}

module.exports = {
    create,
    findAll,
    countAll,
    updateStatus
};
