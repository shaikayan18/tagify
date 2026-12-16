const db = require('../db/db');

/**
 * Data access layer for platform errors and audit logs.
 */

async function log({ level = 'info', message, context = null }) {
    try {
        const serialized = context ? (typeof context === 'string' ? context : JSON.stringify(context)) : null;
        await db.pool.query(
            `INSERT INTO platform_logs (level, message, context) VALUES (?, ?, ?)`,
            [level, message, serialized]
        );
    } catch (e) {
        // Fallback to console if database logging encounters an issue
        console.error('LogRepository fallback error:', e.message);
    }
}

async function findRecent(limit = 50) {
    const [rows] = await db.pool.query(
        `SELECT id, level, message, context, created_at
         FROM platform_logs
         ORDER BY created_at DESC LIMIT ?`,
        [Number(limit)]
    );
    return rows;
}

module.exports = {
    log,
    findRecent
};
