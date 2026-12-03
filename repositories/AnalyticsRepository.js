const db = require('../db/db');

/**
 * Data access layer for scan analytics.
 * Privacy-friendly: only records device category and timestamp.
 */

async function recordScan({ qr_id, token, device_category, user_agent }) {
    await db.pool.query(
        `INSERT INTO scan_analytics (qr_id, token, device_category, user_agent)
         VALUES (?, ?, ?, ?)`,
        [qr_id, token, device_category || 'Mobile', user_agent ? user_agent.substring(0, 500) : null]
    );
}

async function getStatsByQrId(qr_id, days = 30) {
    const safeDays = Math.min(Math.max(parseInt(days, 10) || 30, 1), 365);

    // 1. Total count
    const [totalRows] = await db.pool.query(
        `SELECT COUNT(*) AS total_scans, MAX(scanned_at) AS last_scanned_at
         FROM scan_analytics WHERE qr_id = ?`,
        [qr_id]
    );

    // 2. Breakdown by device category
    const [deviceRows] = await db.pool.query(
        `SELECT device_category, COUNT(*) AS count
         FROM scan_analytics WHERE qr_id = ?
         GROUP BY device_category`,
        [qr_id]
    );

    // 3. Daily trend
    const [dailyRows] = await db.pool.query(
        `SELECT DATE_FORMAT(scanned_at, '%Y-%m-%d') AS day, COUNT(*) AS count
         FROM scan_analytics
         WHERE qr_id = ? AND scanned_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
         GROUP BY day
         ORDER BY day ASC`,
        [qr_id, safeDays]
    );

    // 4. Last 10 scans
    const [recentRows] = await db.pool.query(
        `SELECT device_category, scanned_at
         FROM scan_analytics WHERE qr_id = ?
         ORDER BY scanned_at DESC LIMIT 10`,
        [qr_id]
    );

    return {
        total_scans: totalRows[0]?.total_scans || 0,
        last_scanned_at: totalRows[0]?.last_scanned_at || null,
        device_breakdown: deviceRows,
        daily_trends: dailyRows,
        recent_scans: recentRows
    };
}

async function getStatsByOwnerId(ownerId, daysParam = 30) {
    const isAll = String(daysParam).toLowerCase() === 'all';
    const safeDays = isAll ? 0 : Math.min(Math.max(parseInt(daysParam, 10) || 30, 1), 365);
    const dateClause = isAll ? '' : ` AND sa.scanned_at >= DATE_SUB(CURDATE(), INTERVAL ${safeDays} DAY)`;

    const [totals] = await db.pool.query(
        `SELECT COUNT(*) AS total_scans,
                COUNT(CASE WHEN DATE(sa.scanned_at) = CURDATE() THEN 1 END) AS today_scans,
                COUNT(CASE WHEN sa.scanned_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) THEN 1 END) AS week_scans,
                COUNT(CASE WHEN sa.scanned_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) THEN 1 END) AS month_scans
         FROM scan_analytics sa
         JOIN users u ON sa.qr_id = u.id
         WHERE u.owner_id = ?`,
        [ownerId]
    );

    const [devices] = await db.pool.query(
        `SELECT sa.device_category, COUNT(*) AS count
         FROM scan_analytics sa
         JOIN users u ON sa.qr_id = u.id
         WHERE u.owner_id = ?${dateClause}
         GROUP BY sa.device_category
         ORDER BY count DESC`,
        [ownerId]
    );

    const trendWindow = isAll ? 90 : safeDays;
    const [dailyTrends] = await db.pool.query(
        `SELECT DATE_FORMAT(sa.scanned_at, '%Y-%m-%d') AS day, COUNT(*) AS count
         FROM scan_analytics sa
         JOIN users u ON sa.qr_id = u.id
         WHERE u.owner_id = ? AND sa.scanned_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
         GROUP BY day
         ORDER BY day ASC`,
        [ownerId, trendWindow]
    );

    const [monthlyTrends] = await db.pool.query(
        `SELECT DATE_FORMAT(sa.scanned_at, '%Y-%m') AS month, COUNT(*) AS count
         FROM scan_analytics sa
         JOIN users u ON sa.qr_id = u.id
         WHERE u.owner_id = ? AND sa.scanned_at >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
         GROUP BY month
         ORDER BY month ASC`,
        [ownerId]
    );

    const [recent] = await db.pool.query(
        `SELECT sa.id, sa.qr_id, sa.token, sa.device_category, sa.scanned_at, u.vehicle_number, u.name, u.label
         FROM scan_analytics sa
         JOIN users u ON sa.qr_id = u.id
         WHERE u.owner_id = ?${dateClause}
         ORDER BY sa.scanned_at DESC
         LIMIT 20`,
        [ownerId]
    );

    return {
        total_scans: totals[0]?.total_scans || 0,
        today_scans: totals[0]?.today_scans || 0,
        week_scans: totals[0]?.week_scans || 0,
        month_scans: totals[0]?.month_scans || 0,
        range_days: isAll ? 'all' : safeDays,
        device_breakdown: devices,
        daily_trends: dailyTrends,
        monthly_trends: monthlyTrends,
        recent_scans: recent
    };
}

async function getGlobalStats() {
    const [totalScans] = await db.pool.query(`SELECT COUNT(*) AS total FROM scan_analytics`);
    const [todayScans] = await db.pool.query(
        `SELECT COUNT(*) AS today FROM scan_analytics WHERE DATE(scanned_at) = CURDATE()`
    );
    const [devices] = await db.pool.query(
        `SELECT device_category, COUNT(*) AS count FROM scan_analytics GROUP BY device_category`
    );

    return {
        total_scans: totalScans[0].total,
        today_scans: todayScans[0].today,
        device_breakdown: devices
    };
}

module.exports = {
    recordScan,
    getStatsByQrId,
    getStatsByOwnerId,
    getGlobalStats
};
