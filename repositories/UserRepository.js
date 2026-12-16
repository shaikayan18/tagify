const db = require('../db/db');

/**
 * Data access layer for the `users` table (QR emergency profiles).
 * Uses parameterized queries exclusively to prevent SQL injection.
 */

async function create({
    token,
    name,
    vehicle_number,
    label,
    phone1,
    phone2,
    phone3,
    email,
    email_verified = 0,
    manage_token_hash,
    recovery_code_hash,
    status = 'active',
    notify_on_scan = 1,
    owner_id = null,
    is_guest = 1
}, conn = null) {
    const executor = conn || db.pool;
    const [result] = await executor.query(
        `INSERT INTO users (
            token, name, vehicle_number, label, phone1, phone2, phone3, email, email_verified,
            manage_token_hash, recovery_code_hash, status, notify_on_scan, owner_id, is_guest
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            token,
            name,
            vehicle_number || null,
            label || null,
            phone1,
            phone2 || null,
            phone3 || null,
            email || null,
            email_verified ? 1 : 0,
            manage_token_hash,
            recovery_code_hash || null,
            status,
            notify_on_scan ? 1 : 0,
            owner_id || null,
            is_guest ? 1 : 0
        ]
    );
    return result.insertId;
}

async function countGuestQRsByEmail(email, conn = null) {
    const executor = conn || db.pool;
    const [rows] = await executor.query(
        `SELECT COUNT(*) AS total
         FROM users
         WHERE LOWER(email) = LOWER(?) AND is_guest = 1`,
        [email.trim()]
    );
    return rows[0]?.total || 0;
}

async function findByToken(token) {
    const [rows] = await db.pool.query(
        `SELECT id, token, name, vehicle_number, label, phone1, phone2, phone3, email,
                status, notify_on_scan, last_notified_at, scan_count, created_at, updated_at
         FROM users WHERE token = ?`,
        [token]
    );
    return rows[0] || null;
}

async function findByManageTokenHash(hash) {
    const [rows] = await db.pool.query(
        `SELECT id, token, owner_id, name, vehicle_number, label, phone1, phone2, phone3, email,
                status, notify_on_scan, scan_count, created_at, updated_at
         FROM users WHERE manage_token_hash = ?`,
        [hash]
    );
    return rows[0] || null;
}

async function findByRecoveryCodeHash(hash) {
    const [rows] = await db.pool.query(
        `SELECT id, token, owner_id, name, vehicle_number, label, phone1, phone2, phone3, email, status
         FROM users WHERE recovery_code_hash = ? AND status != 'deleted'`,
        [hash]
    );
    return rows[0] || null;
}

async function findByEmail(email) {
    const [rows] = await db.pool.query(
        `SELECT id, token, name, vehicle_number, label, email, status
         FROM users WHERE LOWER(email) = LOWER(?) AND status != 'deleted'
         ORDER BY created_at DESC`,
        [email]
    );
    return rows;
}

async function updateProfileByManageHash(hash, { name, vehicle_number, label, phone1, phone2, phone3, email, notify_on_scan }) {
    const [result] = await db.pool.query(
        `UPDATE users
         SET name = ?,
             vehicle_number = ?,
             label = ?,
             phone1 = ?,
             phone2 = ?,
             phone3 = ?,
             email = ?,
             notify_on_scan = ?
         WHERE manage_token_hash = ? AND status != 'deleted'`,
        [
            name,
            vehicle_number || null,
            label || null,
            phone1,
            phone2 || null,
            phone3 || null,
            email || null,
            notify_on_scan !== undefined ? (notify_on_scan ? 1 : 0) : 1,
            hash
        ]
    );
    return result.affectedRows;
}

async function updateStatusByManageHash(hash, status) {
    const [result] = await db.pool.query(
        `UPDATE users SET status = ? WHERE manage_token_hash = ?`,
        [status, hash]
    );
    return result.affectedRows;
}

async function updateManageTokenHash(oldHash, newHash) {
    const [result] = await db.pool.query(
        `UPDATE users SET manage_token_hash = ? WHERE manage_token_hash = ? AND status != 'deleted'`,
        [newHash, oldHash]
    );
    return result.affectedRows;
}

async function setManageTokenHashById(id, newHash) {
    const [result] = await db.pool.query(
        `UPDATE users SET manage_token_hash = ? WHERE id = ? AND status != 'deleted'`,
        [newHash, id]
    );
    return result.affectedRows;
}

async function deleteByManageHash(hash) {
    // Permanent deletion of QR profile
    const [result] = await db.pool.query(
        `DELETE FROM users WHERE manage_token_hash = ?`,
        [hash]
    );
    return result.affectedRows;
}

async function incrementScanCount(id) {
    await db.pool.query(
        `UPDATE users SET scan_count = scan_count + 1 WHERE id = ?`,
        [id]
    );
}

async function updateLastNotified(id) {
    await db.pool.query(
        `UPDATE users SET last_notified_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [id]
    );
}

// ── Customer Dashboard & Ownership Functions ───────────────────────────────

async function findByOwner(ownerId) {
    const [rows] = await db.pool.query(
        `SELECT id, token, name, vehicle_number, label, phone1, phone2, phone3, email,
                status, notify_on_scan, scan_count, created_at, updated_at
         FROM users WHERE owner_id = ? AND status != 'deleted' ORDER BY created_at DESC`,
        [ownerId]
    );
    return rows;
}

async function countByOwner(ownerId) {
    const [rows] = await db.pool.query(
        `SELECT COUNT(*) AS total FROM users WHERE owner_id = ? AND status != 'deleted'`,
        [ownerId]
    );
    return rows[0]?.total || 0;
}

async function countByOwnerAndStatus(ownerId, status) {
    const [rows] = await db.pool.query(
        `SELECT COUNT(*) AS total FROM users WHERE owner_id = ? AND status = ?`,
        [ownerId, status]
    );
    return rows[0]?.total || 0;
}

async function findByIdAndOwner(id, ownerId) {
    const [rows] = await db.pool.query(
        `SELECT id, token, name, vehicle_number, label, phone1, phone2, phone3, email,
                status, notify_on_scan, scan_count, created_at, updated_at
         FROM users WHERE id = ? AND owner_id = ?`,
        [id, ownerId]
    );
    return rows[0] || null;
}

async function findByTokenAndOwner(token, ownerId) {
    const [rows] = await db.pool.query(
        `SELECT id, token, name, vehicle_number, label, phone1, phone2, phone3, email,
                status, notify_on_scan, scan_count, created_at, updated_at
         FROM users WHERE token = ? AND owner_id = ?`,
        [token, ownerId]
    );
    return rows[0] || null;
}

async function updateByOwner(id, ownerId, { name, vehicle_number, label, phone1, phone2, phone3, email, notify_on_scan }) {
    const [result] = await db.pool.query(
        `UPDATE users
         SET name = ?,
             vehicle_number = ?,
             label = ?,
             phone1 = ?,
             phone2 = ?,
             phone3 = ?,
             email = ?,
             notify_on_scan = ?
         WHERE id = ? AND owner_id = ?`,
        [
            name,
            vehicle_number || null,
            label || null,
            phone1,
            phone2 || null,
            phone3 || null,
            email || null,
            notify_on_scan !== undefined ? (notify_on_scan ? 1 : 0) : 1,
            id,
            ownerId
        ]
    );
    return result.affectedRows;
}

async function updateStatusByOwner(id, ownerId, status) {
    const [result] = await db.pool.query(
        `UPDATE users SET status = ? WHERE id = ? AND owner_id = ?`,
        [status, id, ownerId]
    );
    return result.affectedRows;
}

async function deleteByIdAndOwner(id, ownerId) {
    const [result] = await db.pool.query(
        `DELETE FROM users WHERE id = ? AND owner_id = ?`,
        [id, ownerId]
    );
    return result.affectedRows;
}

async function disassociateAllByOwner(ownerId) {
    const [result] = await db.pool.query(
        `UPDATE users SET owner_id = NULL WHERE owner_id = ?`,
        [ownerId]
    );
    return result.affectedRows;
}

async function deleteAllByOwner(ownerId) {
    const [result] = await db.pool.query(
        `DELETE FROM users WHERE owner_id = ?`,
        [ownerId]
    );
    return result.affectedRows;
}

async function linkOwner(qrId, accountId, conn = null) {
    const executor = conn || db.pool;
    const [result] = await executor.query(
        `UPDATE users SET owner_id = ? WHERE id = ? AND owner_id IS NULL`,
        [accountId, qrId]
    );
    return result.affectedRows;
}

async function recordClaim(qrId, accountId, method = 'management_token', conn = null) {
    const executor = conn || db.pool;
    await executor.query(
        `INSERT INTO qr_claims (qr_id, account_id, method) VALUES (?, ?, ?)`,
        [qrId, accountId, method]
    );
}

// ── Admin Functions ────────────────────────────────────────────────────────

async function findAll({ limit = 20, offset = 0, status, search }) {
    let sql = `SELECT id, token, name, vehicle_number, label, email, status, scan_count, created_at, updated_at FROM users WHERE 1=1`;
    const params = [];

    if (status) {
        sql += ` AND status = ?`;
        params.push(status);
    }

    if (search) {
        sql += ` AND (name LIKE ? OR vehicle_number LIKE ? OR label LIKE ? OR token LIKE ? OR email LIKE ?)`;
        const wild = `%${search}%`;
        params.push(wild, wild, wild, wild, wild);
    }

    sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));

    const [rows] = await db.pool.query(sql, params);
    return rows;
}

async function countAll({ status, search }) {
    let sql = `SELECT COUNT(*) AS total FROM users WHERE 1=1`;
    const params = [];

    if (status) {
        sql += ` AND status = ?`;
        params.push(status);
    }

    if (search) {
        sql += ` AND (name LIKE ? OR vehicle_number LIKE ? OR label LIKE ? OR token LIKE ? OR email LIKE ?)`;
        const wild = `%${search}%`;
        params.push(wild, wild, wild, wild, wild);
    }

    const [rows] = await db.pool.query(sql, params);
    return rows[0].total;
}

async function adminUpdateStatus(id, status) {
    const [result] = await db.pool.query(
        `UPDATE users SET status = ? WHERE id = ?`,
        [status, id]
    );
    return result.affectedRows;
}

async function adminDelete(id) {
    const [result] = await db.pool.query(
        `DELETE FROM users WHERE id = ?`,
        [id]
    );
    return result.affectedRows;
}

module.exports = {
    create,
    countGuestQRsByEmail,
    findByToken,
    findByManageTokenHash,
    findByRecoveryCodeHash,
    findByEmail,
    updateProfileByManageHash,
    updateStatusByManageHash,
    updateManageTokenHash,
    setManageTokenHashById,
    deleteByManageHash,
    incrementScanCount,
    updateLastNotified,
    findByOwner,
    countByOwner,
    countByOwnerAndStatus,
    findByIdAndOwner,
    findByTokenAndOwner,
    updateByOwner,
    updateStatusByOwner,
    deleteByIdAndOwner,
    disassociateAllByOwner,
    deleteAllByOwner,
    linkOwner,
    recordClaim,
    findAll,
    countAll,
    adminUpdateStatus,
    adminDelete
};
