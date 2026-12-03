const crypto = require('crypto');
const { nanoid } = require('nanoid');
const UserRepository = require('../repositories/UserRepository');
const ReportRepository = require('../repositories/ReportRepository');
const QRService = require('./QRService');
const AnalyticsService = require('./AnalyticsService');
const NotificationService = require('./NotificationService');
const LogRepository = require('../repositories/LogRepository');
const { resolveBaseUrl } = require('../utils/network');

const PHONE_FIELDS = { '1': 'phone1', '2': 'phone2', '3': 'phone3' };

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getBaseUrl() {
    return resolveBaseUrl();
}

/**
 * Register a new login-free emergency QR profile.
 * Generates unique QR token, cryptographically secure management token, and recovery code.
 * Stores only token hashes in the database.
 */
async function register(data, ownerId = null) {
    const token = nanoid(24); // Public QR scan identifier (not sequential DB id)
    const rawManageToken = crypto.randomBytes(32).toString('hex'); // 64 chars
    const manageTokenHash = hashToken(rawManageToken);

    // Human-friendly recovery code (e.g. TAG-4F2A-9B1C)
    const codePart1 = crypto.randomBytes(3).toString('hex').toUpperCase();
    const codePart2 = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rawRecoveryCode = `TAG-${codePart1}-${codePart2}`;
    const recoveryCodeHash = hashToken(rawRecoveryCode);

    const insertId = await UserRepository.create({
        token,
        name: data.name,
        vehicle_number: data.vehicle_number || null,
        label: data.label || null,
        phone1: data.phone1,
        phone2: data.phone2 || null,
        phone3: data.phone3 || null,
        email: data.email || null,
        manage_token_hash: manageTokenHash,
        recovery_code_hash: recoveryCodeHash,
        status: 'active',
        notify_on_scan: data.notify_on_scan !== undefined ? (data.notify_on_scan ? 1 : 0) : 1,
        owner_id: ownerId || null
    });

    const { scanUrl, qrCodeDataUrl, qrSvg } = await QRService.generate(token);
    const baseUrl = getBaseUrl();
    const manageUrl = `${baseUrl}/manage/${rawManageToken}`;

    await LogRepository.log({
        level: 'info',
        message: `New QR tag registered: ${token}${ownerId ? ` (Account #${ownerId})` : ' (Guest)'}`,
        context: { name: data.name, vehicle: data.vehicle_number, ownerId }
    });

    return {
        id: insertId,
        token,
        publicUrl: scanUrl,
        manageToken: rawManageToken, // Returned so guest can save or owner can backup
        manageUrl,
        recoveryCode: rawRecoveryCode,
        qrCode: qrCodeDataUrl,
        qrSvg
    };
}

/**
 * Public profile lookup when a QR is scanned.
 * NEVER exposes contact numbers or private tokens.
 */
async function getPublicProfile(token, req) {
    const user = await UserRepository.findByToken(token);

    if (!user || user.status === 'deleted') {
        return null;
    }

    // Record scan analytics (device category, timestamp)
    try {
        await AnalyticsService.recordScan(user.id, token, req);
        await UserRepository.incrementScanCount(user.id);
    } catch (err) {
        console.error('[UserService] Analytics record error:', err.message);
    }

    // Send owner scan notification if enabled (asynchronous and rate-limited)
    NotificationService.sendScanNotification(user).catch(err => {
        console.error('[UserService] Async sendScanNotification error:', err.message);
    });

    // If profile is inactive, notify scanner but do not provide call buttons
    if (user.status === 'inactive') {
        return {
            status: 'inactive',
            name: user.name,
            vehicle_number: user.vehicle_number,
            label: user.label,
            message: 'This emergency QR tag is currently marked INACTIVE by its owner.'
        };
    }

    // Active profile: return essential emergency info without raw phone numbers
    return {
        status: 'active',
        name: user.name,
        vehicle_number: user.vehicle_number,
        label: user.label,
        has_contact_2: !!user.phone2,
        has_contact_3: !!user.phone3
    };
}

/**
 * Privacy-first phone call redirect.
 * Only active QR profiles can make phone calls.
 */
async function getPhoneForCall(token, index) {
    const phoneField = PHONE_FIELDS[String(index)];
    if (!phoneField) {
        throw Object.assign(new Error('Invalid contact option'), { status: 400 });
    }

    const user = await UserRepository.findByToken(token);
    if (!user || user.status !== 'active' || !user[phoneField]) {
        throw Object.assign(new Error('Contact not available or QR code is inactive'), { status: 404 });
    }

    return user[phoneField];
}

/**
 * Private profile management lookup using secret management token.
 * Authenticates by checking SHA-256 hash.
 */
async function getPrivateProfile(rawManageToken) {
    if (!rawManageToken || typeof rawManageToken !== 'string') {
        throw Object.assign(new Error('Management token is required'), { status: 400 });
    }

    const hash = hashToken(rawManageToken.trim());
    const user = await UserRepository.findByManageTokenHash(hash);

    if (!user || user.status === 'deleted') {
        throw Object.assign(new Error('Invalid or expired private management link'), { status: 404 });
    }

    const analytics = await AnalyticsService.getStatsForQr(user.id);
    const { scanUrl, qrCodeDataUrl, qrSvg } = await QRService.generate(user.token);

    return {
        token: user.token,
        name: user.name,
        vehicle_number: user.vehicle_number,
        label: user.label,
        phone1: user.phone1,
        phone2: user.phone2,
        phone3: user.phone3,
        email: user.email,
        status: user.status,
        notify_on_scan: Boolean(user.notify_on_scan),
        scan_count: user.scan_count,
        created_at: user.created_at,
        updated_at: user.updated_at,
        publicUrl: scanUrl,
        qrCode: qrCodeDataUrl,
        qrSvg,
        analytics
    };
}

/**
 * Update private profile contact and vehicle details.
 * Public QR URL remains preserved.
 */
async function updatePrivateProfile(rawManageToken, updateData) {
    const hash = hashToken(rawManageToken.trim());
    const affected = await UserRepository.updateProfileByManageHash(hash, updateData);

    if (affected === 0) {
        throw Object.assign(new Error('Profile not found or unauthorized'), { status: 404 });
    }

    return { message: 'Profile updated successfully' };
}

/**
 * Update QR status (active / inactive).
 */
async function updateStatus(rawManageToken, status) {
    if (!['active', 'inactive'].includes(status)) {
        throw Object.assign(new Error('Invalid status. Must be "active" or "inactive"'), { status: 400 });
    }

    const hash = hashToken(rawManageToken.trim());
    const affected = await UserRepository.updateStatusByManageHash(hash, status);

    if (affected === 0) {
        throw Object.assign(new Error('Profile not found or unauthorized'), { status: 404 });
    }

    return { message: `Tag status updated to ${status}` };
}

/**
 * Permanently delete private QR profile.
 */
async function deletePrivateProfile(rawManageToken) {
    const hash = hashToken(rawManageToken.trim());
    const affected = await UserRepository.deleteByManageHash(hash);

    if (affected === 0) {
        throw Object.assign(new Error('Profile not found or unauthorized'), { status: 404 });
    }

    return { message: 'QR profile permanently deleted' };
}

/**
 * Regenerate the private management link.
 * Invalidates old token and returns new one.
 */
async function regenerateManageToken(rawManageToken) {
    const oldHash = hashToken(rawManageToken.trim());
    const user = await UserRepository.findByManageTokenHash(oldHash);

    if (!user || user.status === 'deleted') {
        throw Object.assign(new Error('Profile not found or unauthorized'), { status: 404 });
    }

    const newManageToken = crypto.randomBytes(32).toString('hex');
    const newHash = hashToken(newManageToken);

    await UserRepository.updateManageTokenHash(oldHash, newHash);

    const baseUrl = getBaseUrl();
    const newManageUrl = `${baseUrl}/manage/${newManageToken}`;

    return {
        manageToken: newManageToken,
        manageUrl: newManageUrl
    };
}

/**
 * Recovery Option 1: Recover access via offline recovery code.
 */
async function recoverViaCode(rawRecoveryCode) {
    const cleanCode = rawRecoveryCode.trim().toUpperCase();
    const hash = hashToken(cleanCode);

    const user = await UserRepository.findByRecoveryCodeHash(hash);
    if (!user) {
        throw Object.assign(new Error('Invalid or unrecognized recovery code'), { status: 404 });
    }

    // Generate new management token
    const newManageToken = crypto.randomBytes(32).toString('hex');
    const newManageHash = hashToken(newManageToken);
    await UserRepository.setManageTokenHashById(user.id, newManageHash);

    const baseUrl = getBaseUrl();
    const newManageUrl = `${baseUrl}/manage/${newManageToken}`;

    return {
        message: 'Recovery successful! Here is your new private management link.',
        manageToken: newManageToken,
        manageUrl: newManageUrl
    };
}

/**
 * Recovery Option 2: Recover access via email address.
 */
async function recoverViaEmail(email) {
    const users = await UserRepository.findByEmail(email.trim().toLowerCase());

    if (users.length > 0) {
        // Recover the most recent profile or all
        for (const user of users) {
            const newManageToken = crypto.randomBytes(32).toString('hex');
            const newManageHash = hashToken(newManageToken);
            await UserRepository.setManageTokenHashById(user.id, newManageHash);

            const baseUrl = getBaseUrl();
            const manageUrl = `${baseUrl}/manage/${newManageToken}`;

            await NotificationService.sendRecoveryEmail(user.email, manageUrl, null);
        }
    }

    // Always return success message to prevent email harvesting
    return {
        message: 'If a matching emergency tag is associated with that email, a recovery link has been dispatched.'
    };
}

/**
 * Report an abusive QR profile.
 */
async function reportAbuse(token, reason, details) {
    await ReportRepository.create({
        qr_token: token,
        reason,
        details
    });

    await LogRepository.log({
        level: 'warn',
        message: `Report filed against QR ${token}`,
        context: { reason, details }
    });

    return { message: 'Report submitted. Our moderation team will investigate.' };
}

module.exports = {
    register,
    getPublicProfile,
    getPhoneForCall,
    getPrivateProfile,
    updatePrivateProfile,
    updateStatus,
    deletePrivateProfile,
    regenerateManageToken,
    recoverViaCode,
    recoverViaEmail,
    reportAbuse
};
