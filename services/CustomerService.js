const crypto = require('crypto');
const db = require('../db/db');
const UserRepository = require('../repositories/UserRepository');
const AnalyticsRepository = require('../repositories/AnalyticsRepository');
const QRService = require('./QRService');
const LogRepository = require('../repositories/LogRepository');

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Customer SaaS Dashboard Service.
 * Provides authenticated multi-QR management, claiming, and aggregated analytics.
 */

async function getDashboardOverview(userId) {
    const totalQRs = await UserRepository.countByOwner(userId);
    const activeQRs = await UserRepository.countByOwnerAndStatus(userId, 'active');
    const inactiveQRs = await UserRepository.countByOwnerAndStatus(userId, 'inactive');
    const stats = await AnalyticsRepository.getStatsByOwnerId(userId, 14);

    const qrs = await UserRepository.findByOwner(userId);

    return {
        metrics: {
            total_qrs: totalQRs,
            active_qrs: activeQRs,
            inactive_qrs: inactiveQRs,
            total_scans: stats.total_scans,
            today_scans: stats.today_scans,
            week_scans: stats.week_scans,
            month_scans: stats.month_scans
        },
        device_breakdown: stats.device_breakdown,
        daily_trends: stats.daily_trends,
        recent_activity: stats.recent_scans,
        recent_qrs: qrs.slice(0, 5)
    };
}

async function getMyQRs(userId) {
    const qrs = await UserRepository.findByOwner(userId);
    const formatted = [];

    for (const qr of qrs) {
        formatted.push({
            id: qr.id,
            token: qr.token,
            name: qr.name,
            vehicle_number: qr.vehicle_number,
            label: qr.label,
            phone1: qr.phone1,
            phone2: qr.phone2,
            phone3: qr.phone3,
            email: qr.email,
            status: qr.status,
            scan_count: qr.scan_count,
            notify_on_scan: Boolean(qr.notify_on_scan),
            created_at: qr.created_at,
            updated_at: qr.updated_at,
            publicUrl: QRService.getScanUrl(qr.token)
        });
    }

    return formatted;
}

async function getMyQR(userId, qrId) {
    const qr = await UserRepository.findByIdAndOwner(qrId, userId);
    if (!qr || qr.status === 'deleted') {
        throw Object.assign(new Error('QR Code not found or unauthorized'), { status: 404 });
    }

    const { scanUrl, qrCodeDataUrl, qrSvg } = await QRService.generate(qr.token);
    const analytics = await AnalyticsRepository.getStatsByQrId(qr.id);

    return {
        id: qr.id,
        token: qr.token,
        name: qr.name,
        vehicle_number: qr.vehicle_number,
        label: qr.label,
        phone1: qr.phone1,
        phone2: qr.phone2,
        phone3: qr.phone3,
        email: qr.email,
        status: qr.status,
        notify_on_scan: Boolean(qr.notify_on_scan),
        scan_count: qr.scan_count,
        created_at: qr.created_at,
        updated_at: qr.updated_at,
        publicUrl: scanUrl,
        qrCode: qrCodeDataUrl,
        qrSvg,
        analytics
    };
}

async function updateMyQR(userId, qrId, data) {
    const qr = await UserRepository.findByIdAndOwner(qrId, userId);
    if (!qr || qr.status === 'deleted') {
        throw Object.assign(new Error('QR Code not found or unauthorized'), { status: 404 });
    }

    await UserRepository.updateByOwner(qrId, userId, {
        name: data.name,
        vehicle_number: data.vehicle_number,
        label: data.label,
        phone1: data.phone1,
        phone2: data.phone2,
        phone3: data.phone3,
        email: data.email,
        notify_on_scan: data.notify_on_scan
    });

    return { message: 'Tag updated successfully' };
}

async function toggleMyQRStatus(userId, qrId, status) {
    if (!['active', 'inactive'].includes(status)) {
        throw Object.assign(new Error('Invalid status. Must be "active" or "inactive"'), { status: 400 });
    }

    const qr = await UserRepository.findByIdAndOwner(qrId, userId);
    if (!qr || qr.status === 'deleted') {
        throw Object.assign(new Error('QR Code not found or unauthorized'), { status: 404 });
    }

    await UserRepository.updateStatusByOwner(qrId, userId, status);
    return { message: `Tag status updated to ${status}` };
}

async function deleteMyQR(userId, qrId) {
    const qr = await UserRepository.findByIdAndOwner(qrId, userId);
    if (!qr) {
        throw Object.assign(new Error('QR Code not found or unauthorized'), { status: 404 });
    }

    await UserRepository.deleteByIdAndOwner(qrId, userId);

    await LogRepository.log({
        level: 'info',
        message: `Account #${userId} deleted QR #${qrId} (${qr.token})`
    });

    return { message: 'QR Code permanently deleted' };
}

/**
 * Authenticated Recovery Preview.
 * Validates recovery token hash AFTER customer authentication and returns non-sensitive preview + claim status.
 */
async function previewRecoveryQR(userId, rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
        throw Object.assign(new Error('Recovery token is required'), { status: 400 });
    }

    let cleaned = rawToken.trim();
    if (cleaned.includes('/manage/')) {
        cleaned = cleaned.split('/manage/').pop().split('?')[0].split('#')[0].trim();
    }

    const hash = hashToken(cleaned);
    const qr = await UserRepository.findByManageTokenHash(hash);

    if (!qr || qr.status === 'deleted') {
        throw Object.assign(new Error('Invalid or expired recovery link.'), { status: 404 });
    }

    if (qr.owner_id && qr.owner_id !== userId) {
        throw Object.assign(
            new Error('This QR code is already claimed by another customer account.'),
            { status: 403 }
        );
    }

    const { scanUrl, qrCodeDataUrl } = await QRService.generate(qr.token);

    return {
        id: qr.id,
        token: qr.token,
        name: qr.name,
        vehicle_number: qr.vehicle_number,
        label: qr.label,
        status: qr.status,
        scan_count: qr.scan_count,
        alreadyOwned: qr.owner_id === userId,
        publicUrl: scanUrl,
        qrCode: qrCodeDataUrl
    };
}

/**
 * Guest-to-Account QR Claiming System.
 * Uses a MySQL transaction with row locking (`FOR UPDATE`), prevents duplicate claims,
 * and rotates/invalidates the recovery token after successful claiming.
 */
async function claimQR(userId, rawCredential) {
    if (!rawCredential || typeof rawCredential !== 'string') {
        throw Object.assign(new Error('Private recovery link or credential is required'), { status: 400 });
    }

    let cleaned = rawCredential.trim();
    if (cleaned.includes('/manage/')) {
        const parts = cleaned.split('/manage/');
        cleaned = parts[parts.length - 1].split('?')[0].split('#')[0].trim();
    }

    const hash = hashToken(cleaned);
    const codeHash = hashToken(cleaned.toUpperCase());

    const conn = await db.pool.getConnection();
    try {
        await conn.beginTransaction();

        // 1. Lock by management/recovery token hash
        let [rows] = await conn.query(
            `SELECT id, token, owner_id, name, vehicle_number, label, status
             FROM users
             WHERE manage_token_hash = ?
             FOR UPDATE`,
            [hash]
        );
        let qr = rows[0] || null;

        // 2. Fallback: lock by legacy recovery code hash for existing customers
        if (!qr) {
            [rows] = await conn.query(
                `SELECT id, token, owner_id, name, vehicle_number, label, status
                 FROM users
                 WHERE recovery_code_hash = ? AND status != 'deleted'
                 FOR UPDATE`,
                [codeHash]
            );
            qr = rows[0] || null;
        }

        if (!qr || qr.status === 'deleted') {
            await conn.rollback();
            throw Object.assign(new Error('Invalid or expired recovery link. QR code not found.'), { status: 404 });
        }

        // Security check: cannot claim an already-claimed QR owned by another account
        if (qr.owner_id && qr.owner_id !== userId) {
            await conn.rollback();
            throw Object.assign(
                new Error('This QR code is already linked to another customer account. If you need assistance, please contact support.'),
                { status: 400 }
            );
        }

        if (qr.owner_id === userId) {
            await conn.rollback();
            return {
                message: 'This QR code is already linked to your account.',
                qr: {
                    id: qr.id,
                    token: qr.token,
                    name: qr.name,
                    vehicle_number: qr.vehicle_number,
                    label: qr.label,
                    status: qr.status
                }
            };
        }

        // Atomically claim ownership AND rotate/invalidate the guest recovery token
        const rotatedHash = hashToken(crypto.randomBytes(32).toString('hex'));
        const [updateRes] = await conn.query(
            `UPDATE users
             SET owner_id = ?,
                 manage_token_hash = ?,
                 recovery_code_hash = NULL
             WHERE id = ? AND owner_id IS NULL`,
            [userId, rotatedHash, qr.id]
        );

        if (updateRes.affectedRows !== 1) {
            await conn.rollback();
            throw Object.assign(
                new Error('This QR code was already claimed.'),
                { status: 409 }
            );
        }

        await UserRepository.recordClaim(qr.id, userId, 'recovery_token', conn);
        await conn.commit();

        await LogRepository.log({
            level: 'info',
            message: `Guest QR #${qr.id} (${qr.token}) successfully claimed by customer account #${userId}`
        });

        return {
            message: 'QR code successfully claimed and linked to your dashboard!',
            qr: {
                id: qr.id,
                token: qr.token,
                name: qr.name,
                vehicle_number: qr.vehicle_number,
                label: qr.label,
                status: qr.status
            }
        };
    } catch (err) {
        try { await conn.rollback(); } catch (_) {}
        throw err;
    } finally {
        conn.release();
    }
}

async function getCustomerAnalytics(userId, days) {
    return AnalyticsRepository.getStatsByOwnerId(userId, days);
}

module.exports = {
    getDashboardOverview,
    getMyQRs,
    getMyQR,
    updateMyQR,
    toggleMyQRStatus,
    deleteMyQR,
    previewRecoveryQR,
    claimQR,
    getCustomerAnalytics
};
