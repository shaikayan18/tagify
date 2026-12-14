const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const AccountRepository = require('../repositories/AccountRepository');
const UserRepository = require('../repositories/UserRepository');
const NotificationService = require('./NotificationService');
const LogRepository = require('../repositories/LogRepository');
const { resolveBaseUrl } = require('../utils/network');

const BCRYPT_ROUNDS = 12;
// Constant-time dummy hash to mitigate user enumeration timing attacks
const DUMMY_HASH = '$2a$12$e8YQzI54oU7L8K9j0M1n2O3P4Q5R6S7T8U9V0W1X2Y3Z4a5b6c7d8e';

function getJwtSecret() {
    return process.env.JWT_SECRET || 'tagify-customer-session-secret-key-production';
}

function generateToken(user) {
    return jwt.sign(
        {
            id: user.id,
            email: user.email,
            name: user.name,
            role: 'customer'
        },
        getJwtSecret(),
        { expiresIn: '7d' }
    );
}

/**
 * Customer Registration (Optional).
 * Allows users to create an account to manage multiple QR tags in one dashboard.
 */
async function register({ email, password, name }) {
    const cleanEmail = email.toLowerCase().trim();
    const existing = await AccountRepository.findByEmail(cleanEmail);

    if (existing) {
        throw Object.assign(new Error('An account with this email address already exists'), { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const accountId = await AccountRepository.create({
        email: cleanEmail,
        hashedPassword,
        name: name ? name.trim() : null
    });

    const user = { id: accountId, email: cleanEmail, name: name ? name.trim() : null };
    const token = generateToken(user);

    await LogRepository.log({
        level: 'info',
        message: `New customer registered: ${cleanEmail}`,
        context: { accountId }
    });

    // Fire-and-forget admin notification so registration never fails on email errors
    setImmediate(async () => {
        try {
            const priorGuestCount = await UserRepository.countGuestQRsByEmail(cleanEmail);
            const registrationType = priorGuestCount > 0 ? 'Guest-to-Account Conversion' : 'Normal Registration';
            await NotificationService.sendAdminNewUserNotification({
                accountId,
                name: user.name,
                email: cleanEmail,
                registeredAt: new Date(),
                registrationType
            });
        } catch (notifyErr) {
            console.error('[Auth] Async admin registration notification error:', notifyErr.message);
        }
    });

    return { token, user };
}

/**
 * Customer Login.
 * Uses timing-safe hash comparison.
 */
async function login({ email, password }) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await AccountRepository.findByEmail(cleanEmail);

    const hashToCompare = user ? user.password : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hashToCompare);

    if (!user || !isMatch) {
        throw Object.assign(new Error('Invalid email or password'), { status: 401 });
    }

    const token = generateToken(user);

    await LogRepository.log({
        level: 'info',
        message: `Customer logged in: ${cleanEmail}`,
        context: { accountId: user.id }
    });

    return {
        token,
        user: {
            id: user.id,
            email: user.email,
            name: user.name
        }
    };
}

/**
 * Get Authenticated Customer Profile with summary stats.
 */
async function getMe(userId) {
    const user = await AccountRepository.findById(userId);
    if (!user) {
        throw Object.assign(new Error('Account not found'), { status: 404 });
    }

    const qrCount = await UserRepository.countByOwner(userId);

    return {
        id: user.id,
        email: user.email,
        name: user.name,
        is_verified: Boolean(user.is_verified),
        qr_count: qrCount,
        created_at: user.created_at
    };
}

/**
 * Update Customer Account Profile & Password.
 */
async function updateAccount(userId, { name, email, currentPassword, newPassword }) {
    const user = await AccountRepository.findByIdWithPassword(userId);
    if (!user) {
        throw Object.assign(new Error('Account not found'), { status: 404 });
    }

    // 1. Password update check
    if (newPassword) {
        if (!currentPassword) {
            throw Object.assign(new Error('Current password is required to set a new password'), { status: 400 });
        }
        const isMatch = await bcrypt.compare(currentPassword, user.password);
        if (!isMatch) {
            throw Object.assign(new Error('Current password does not match'), { status: 400 });
        }
        const hashedNew = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
        await AccountRepository.updatePassword(userId, hashedNew);
    }

    // 2. Profile fields update
    const updatedName = name !== undefined ? (name ? name.trim() : null) : user.name;
    let updatedEmail = user.email;

    if (email && email.toLowerCase().trim() !== user.email) {
        const cleanEmail = email.toLowerCase().trim();
        const existing = await AccountRepository.findByEmail(cleanEmail);
        if (existing && existing.id !== userId) {
            throw Object.assign(new Error('This email address is already in use by another account'), { status: 400 });
        }
        updatedEmail = cleanEmail;
    }

    await AccountRepository.updateProfile(userId, { name: updatedName, email: updatedEmail });

    return {
        message: 'Account updated successfully',
        user: { id: userId, name: updatedName, email: updatedEmail }
    };
}

/**
 * Forgot Password Flow.
 * Generates secure reset token and dispatches reset email.
 */
async function forgotPassword(email) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await AccountRepository.findByEmail(cleanEmail);

    if (user) {
        const rawToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour validity

        await AccountRepository.setResetToken(cleanEmail, rawToken, expiresAt);

        const baseUrl = resolveBaseUrl();
        const resetUrl = `${baseUrl}/reset-password?token=${rawToken}`;

        await NotificationService.sendPasswordResetEmail(cleanEmail, resetUrl);
    }

    // Always return generic confirmation to protect against email enumeration
    return {
        message: 'If an account exists with that email, password reset instructions have been dispatched.'
    };
}

/**
 * Reset Password Flow.
 */
async function resetPassword(token, newPassword) {
    const user = await AccountRepository.findByResetToken(token);
    if (!user) {
        throw Object.assign(new Error('Password reset link is invalid or has expired'), { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await AccountRepository.updatePassword(user.id, hashedPassword);
    await AccountRepository.clearResetToken(user.id);

    await LogRepository.log({
        level: 'info',
        message: `Password reset completed for account #${user.id}`
    });

    return { message: 'Password reset successful. You may now log in with your new password.' };
}

/**
 * Delete Customer Account.
 * Handles associated QR codes based on user preference:
 * - 'delete': Permanently erases all associated QR codes.
 * - 'transfer_to_guest': Disassociates QR codes so they remain active as guest tags.
 */
async function deleteAccount(userId, { qrAction = 'delete', password }) {
    const user = await AccountRepository.findByIdWithPassword(userId);
    if (!user) {
        throw Object.assign(new Error('Account not found'), { status: 404 });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
        throw Object.assign(new Error('Incorrect password confirmation'), { status: 400 });
    }

    if (qrAction === 'transfer_to_guest') {
        // Disassociate QR codes from account
        await UserRepository.disassociateAllByOwner(userId);
    } else {
        // Delete all associated QR codes
        await UserRepository.deleteAllByOwner(userId);
    }

    await AccountRepository.deleteById(userId);

    await LogRepository.log({
        level: 'info',
        message: `Account #${userId} deleted with QR policy: ${qrAction}`
    });

    return { message: 'Account deleted successfully' };
}

module.exports = {
    register,
    login,
    getMe,
    updateAccount,
    forgotPassword,
    resetPassword,
    deleteAccount
};
