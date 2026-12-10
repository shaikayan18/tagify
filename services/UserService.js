const crypto = require('crypto');
const { nanoid } = require('nanoid');
const db = require('../db/db');
const UserRepository = require('../repositories/UserRepository');
const AccountRepository = require('../repositories/AccountRepository');
const GuestVerificationRepository = require('../repositories/GuestVerificationRepository');
const ReportRepository = require('../repositories/ReportRepository');
const QRService = require('./QRService');
const AnalyticsService = require('./AnalyticsService');
const NotificationService = require('./NotificationService');
const LogRepository = require('../repositories/LogRepository');
const { resolveBaseUrl } = require('../utils/network');

const PHONE_FIELDS = { '1': 'phone1', '2': 'phone2', '3': 'phone3' };
const GUEST_MAX_QRS = 3;
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const OTP_MAX_RESENDS = 5; // max 5 OTP requests per email per hour
const OTP_MAX_ATTEMPTS = 5;
const VERIFIED_TOKEN_TTL_MS = 30 * 60 * 1000;
const GUEST_OTP_PURPOSE = 'guest_qr';

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getBaseUrl() {
    return resolveBaseUrl();
}

/**
 * Send a 6-digit OTP to a guest email address.
 * First checks whether the email belongs to an existing registered account —
 * if registered, stops immediately without sending any OTP/verification email.
 */
async function sendGuestOtp(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) {
        throw Object.assign(new Error('Valid email address is required'), { status: 400 });
    }

    const existingAccount = await AccountRepository.findByEmail(cleanEmail);
    if (existingAccount) {
        throw Object.assign(
            new Error('This email address is already registered with Tagify. Please log in to your account to generate and manage your QR codes.'),
            { status: 409, code: 'EMAIL_ALREADY_REGISTERED' }
        );
    }

    const existing = await GuestVerificationRepository.findByEmail(cleanEmail);
    let nextResendCount = 1;
    if (existing && existing.last_sent_at) {
        const elapsed = Date.now() - new Date(existing.last_sent_at).getTime();
        if (elapsed < OTP_COOLDOWN_MS) {
            const waitSec = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
            throw Object.assign(new Error(`Please wait ${waitSec}s before requesting another OTP.`), { status: 429 });
        }
        if (elapsed < OTP_WINDOW_MS) {
            if (existing.resend_count >= OTP_MAX_RESENDS) {
                throw Object.assign(new Error('Maximum 5 OTP requests per hour reached for this email. Please try again later.'), { status: 429 });
            }
            nextResendCount = existing.resend_count + 1;
        }
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashToken(`${cleanEmail}:${GUEST_OTP_PURPOSE}:${otp}`);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    const delivery = await NotificationService.sendGuestOtpEmail(cleanEmail, otp);
    if (!delivery || !delivery.sent) {
        throw Object.assign(
            new Error((delivery && delivery.error) || 'Could not send verification email right now. Please try again.'),
            { status: (delivery && delivery.statusCode) || 502 }
        );
    }

    // Store/overwrite OTP hash only after email delivery succeeded (invalidates previous OTP)
    await GuestVerificationRepository.upsertOtp({
        email: cleanEmail,
        purpose: GUEST_OTP_PURPOSE,
        otpHash,
        expiresAt,
        resendCount: nextResendCount
    });

    return {
        message: 'Verification code sent to your email address.'
    };
}

/**
 * Verify 6-digit OTP and issue a short-lived cryptographic verification token.
 */
async function verifyGuestOtp(email, otp) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanOtp = String(otp || '').trim();

    const record = await GuestVerificationRepository.findByEmail(cleanEmail);
    if (!record || !record.otp_hash || !record.otp_expires_at || (record.purpose && record.purpose !== GUEST_OTP_PURPOSE)) {
        throw Object.assign(new Error('No active verification code found. Please request a new code.'), { status: 400 });
    }

    if (new Date(record.otp_expires_at) <= new Date()) {
        throw Object.assign(new Error('Verification code has expired. Please request a new code.'), { status: 400 });
    }

    if (record.attempts >= OTP_MAX_ATTEMPTS) {
        throw Object.assign(new Error('Too many incorrect attempts. Please request a new verification code.'), { status: 429 });
    }

    const expectedBuf = Buffer.from(record.otp_hash, 'hex');
    const actualBuf = Buffer.from(hashToken(`${cleanEmail}:${GUEST_OTP_PURPOSE}:${cleanOtp}`), 'hex');
    const isMatch = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isMatch) {
        await GuestVerificationRepository.incrementAttempts(cleanEmail);
        throw Object.assign(new Error('Invalid verification code. Please check and try again.'), { status: 400 });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verificationTokenHash = hashToken(verificationToken);
    const tokenExpiresAt = new Date(Date.now() + VERIFIED_TOKEN_TTL_MS);

    await GuestVerificationRepository.markVerified({
        email: cleanEmail,
        verificationTokenHash,
        tokenExpiresAt
    });

    return {
        verified: true,
        verificationToken
    };
}

/**
 * Register a new emergency QR profile (guest with verified email + 3-QR limit, or authenticated unlimited).
 * Generates unique QR token, cryptographically secure recovery token, and stores only hashes in DB.
 */
async function register(data, ownerId = null) {
    const token = nanoid(24); // Public QR scan identifier (not sequential DB id)
    const rawManageToken = crypto.randomBytes(32).toString('hex'); // 64 chars
    const manageTokenHash = hashToken(rawManageToken);

    // Legacy recovery code hash retained internally for existing migration compatibility
    const codePart1 = crypto.randomBytes(3).toString('hex').toUpperCase();
    const codePart2 = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rawRecoveryCode = `TAG-${codePart1}-${codePart2}`;
    const recoveryCodeHash = hashToken(rawRecoveryCode);

    const cleanEmail = data.email ? String(data.email).trim().toLowerCase() : null;
    let insertId;

    if (ownerId) {
        // Authenticated registered users have unlimited QR generation
        insertId = await UserRepository.create({
            token,
            name: data.name,
            vehicle_number: data.vehicle_number || null,
            label: data.label || null,
            phone1: data.phone1,
            phone2: data.phone2 || null,
            phone3: data.phone3 || null,
            email: cleanEmail,
            email_verified: cleanEmail ? 1 : 0,
            manage_token_hash: manageTokenHash,
            recovery_code_hash: recoveryCodeHash,
            status: 'active',
            notify_on_scan: data.notify_on_scan !== undefined ? (data.notify_on_scan ? 1 : 0) : 1,
            owner_id: ownerId,
            is_guest: 0
        });
    } else {
        // Guest generation requires verified email + atomic 3-QR quota enforcement
        if (!cleanEmail) {
            throw Object.assign(new Error('Valid email address is required to generate a QR code.'), { status: 400 });
        }
        if (!data.verificationToken || typeof data.verificationToken !== 'string') {
            throw Object.assign(new Error('Please verify your email address before generating a QR code.'), { status: 403 });
        }

        const conn = await db.pool.getConnection();
        try {
            await conn.beginTransaction();

            // Lock guest verification row to serialize concurrent guest QR generation for the same email
            const gv = await GuestVerificationRepository.lockByEmail(conn, cleanEmail);
            const submittedTokenHash = hashToken(data.verificationToken.trim());
            const isVerified = Boolean(
                gv &&
                gv.verified_at &&
                gv.verification_token_hash &&
                gv.token_expires_at &&
                new Date(gv.token_expires_at) > new Date() &&
                gv.verification_token_hash === submittedTokenHash
            );

            if (!isVerified) {
                await conn.rollback();
                throw Object.assign(
                    new Error('Email verification expired or invalid. Please verify your email address again.'),
                    { status: 403 }
                );
            }

            // Registered email check inside transaction (prevents registered users from using guest mode)
            const [regAccRows] = await conn.query(
                `SELECT id FROM accounts WHERE LOWER(email) = LOWER(?) LIMIT 1 FOR UPDATE`,
                [cleanEmail]
            );
            if (regAccRows.length > 0) {
                await conn.rollback();
                throw Object.assign(
                    new Error('This email is already registered with Tagify. Please log in to generate and manage your QR codes.'),
                    { status: 403, code: 'EMAIL_ALREADY_REGISTERED' }
                );
            }

            const recordedCount = gv.guest_qr_count || 0;
            const tableCount = await UserRepository.countGuestQRsByEmail(cleanEmail, conn);
            const effectiveGuestCount = Math.max(recordedCount, tableCount);

            if (effectiveGuestCount >= GUEST_MAX_QRS) {
                await conn.rollback();
                throw Object.assign(
                    new Error('You have used all 3 free QR codes. Register for a free Tagify account to manage your QR codes and generate unlimited QR codes.'),
                    { status: 403, code: 'GUEST_LIMIT_REACHED' }
                );
            }

            insertId = await UserRepository.create({
                token,
                name: data.name,
                vehicle_number: data.vehicle_number || null,
                label: data.label || null,
                phone1: data.phone1,
                phone2: data.phone2 || null,
                phone3: data.phone3 || null,
                email: cleanEmail,
                email_verified: 1,
                manage_token_hash: manageTokenHash,
                recovery_code_hash: recoveryCodeHash,
                status: 'active',
                notify_on_scan: data.notify_on_scan !== undefined ? (data.notify_on_scan ? 1 : 0) : 1,
                owner_id: null,
                is_guest: 1
            }, conn);

            await GuestVerificationRepository.setGuestQrCount(conn, cleanEmail, effectiveGuestCount + 1);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch (_) {}
            throw err;
        } finally {
            conn.release();
        }
    }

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
        manageToken: rawManageToken,
        manageUrl,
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
    sendGuestOtp,
    verifyGuestOtp,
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
