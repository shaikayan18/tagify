const db = require('../db/db');

/**
 * Data access layer for `guest_verifications` table.
 * Stores hashed OTPs, resend throttling metadata, and verified session proof hashes.
 */

async function findByEmail(email, conn = null) {
    const executor = conn || db.pool;
    const [rows] = await executor.query(
        `SELECT email, purpose, otp_hash, otp_expires_at, attempts, resend_count, last_sent_at,
                verified_at, verification_token_hash, token_expires_at, guest_qr_count
         FROM guest_verifications
         WHERE email = ?`,
        [email.toLowerCase().trim()]
    );
    return rows[0] || null;
}

async function lockByEmail(conn, email) {
    const [rows] = await conn.query(
        `SELECT email, purpose, otp_hash, otp_expires_at, attempts, resend_count, last_sent_at,
                verified_at, verification_token_hash, token_expires_at, guest_qr_count
         FROM guest_verifications
         WHERE email = ?
         FOR UPDATE`,
        [email.toLowerCase().trim()]
    );
    return rows[0] || null;
}

async function setGuestQrCount(conn, email, newCount) {
    await conn.query(
        `UPDATE guest_verifications SET guest_qr_count = ? WHERE email = ?`,
        [newCount, email.toLowerCase().trim()]
    );
}

async function upsertOtp({ email, purpose = 'guest_qr', otpHash, expiresAt, resendCount }) {
    const cleanEmail = email.toLowerCase().trim();
    await db.pool.query(
        `INSERT INTO guest_verifications (email, purpose, otp_hash, otp_expires_at, attempts, resend_count, last_sent_at)
         VALUES (?, ?, ?, ?, 0, ?, NOW())
         ON DUPLICATE KEY UPDATE
            purpose = VALUES(purpose),
            otp_hash = VALUES(otp_hash),
            otp_expires_at = VALUES(otp_expires_at),
            attempts = 0,
            resend_count = VALUES(resend_count),
            last_sent_at = NOW()`,
        [cleanEmail, purpose, otpHash, expiresAt, resendCount]
    );
}

async function incrementAttempts(email) {
    await db.pool.query(
        `UPDATE guest_verifications SET attempts = attempts + 1 WHERE email = ?`,
        [email.toLowerCase().trim()]
    );
}

async function markVerified({ email, verificationTokenHash, tokenExpiresAt }) {
    await db.pool.query(
        `UPDATE guest_verifications
         SET otp_hash = NULL,
             otp_expires_at = NULL,
             attempts = 0,
             verified_at = NOW(),
             verification_token_hash = ?,
             token_expires_at = ?
         WHERE email = ?`,
        [verificationTokenHash, tokenExpiresAt, email.toLowerCase().trim()]
    );
}

module.exports = {
    findByEmail,
    lockByEmail,
    upsertOtp,
    incrementAttempts,
    markVerified,
    setGuestQrCount
};
