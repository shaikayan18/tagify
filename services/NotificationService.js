const nodemailer = require('nodemailer');
const UserRepository = require('../repositories/UserRepository');
const LogRepository = require('../repositories/LogRepository');

/**
 * Notification Service for Tagify.
 * Sends email alerts when a QR is scanned, with configurable rate limits.
 * Gracefully falls back to mock/console logging if SMTP is unconfigured.
 */

// Rate limit: at most 1 email alert per 10 minutes (600,000 ms) per QR code
const SCAN_NOTIFICATION_COOLDOWN_MS = 10 * 60 * 1000;

function createTransporter() {
    const host = process.env.SMTP_HOST;
    const port = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 587;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (host && user && pass) {
        return nodemailer.createTransport({
            host,
            port,
            secure: port === 465,
            auth: { user, pass }
        });
    }
    return null;
}

const transporter = createTransporter();

async function sendScanNotification(profile) {
    try {
        if (!profile.notify_on_scan || !profile.email) {
            return;
        }

        // Rate-limiting check: prevent notification spam
        if (profile.last_notified_at) {
            const lastNotified = new Date(profile.last_notified_at).getTime();
            const now = Date.now();
            if (now - lastNotified < SCAN_NOTIFICATION_COOLDOWN_MS) {
                console.log(`[Notification] Cooldown active for QR: ${profile.token}. Skipping email.`);
                return;
            }
        }

        const scanTime = new Date().toLocaleString('en-US', {
            dateStyle: 'medium',
            timeStyle: 'short'
        });

        const subject = `🚨 [Tagify Alert] Your QR tag was scanned (${profile.vehicle_number || profile.label || 'Emergency Tag'})`;
        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f19; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 540px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="background: #3b82f6; color: #fff; font-weight: 800; padding: 6px 14px; border-radius: 8px; font-size: 14px; letter-spacing: 1px;">TAGIFY EMERGENCY ALERT</span>
                </div>
                <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">Your Emergency QR Code was just scanned</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6;">
                    Someone scanned the QR code attached to your vehicle or asset. If you parked somewhere requiring attention, someone may be trying to contact you.
                </p>
                <div style="background: #131d31; border: 1px solid #233554; border-radius: 8px; padding: 14px; margin: 18px 0;">
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Owner:</strong> ${profile.name}</p>
                    ${profile.vehicle_number ? `<p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Vehicle:</strong> ${profile.vehicle_number}</p>` : ''}
                    ${profile.label ? `<p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Label:</strong> ${profile.label}</p>` : ''}
                    <p style="margin: 4px 0; font-size: 13px; color: #64748b;"><strong>Scan Time:</strong> ${scanTime}</p>
                </div>
                <p style="color: #94a3b8; font-size: 12px;">
                    This is an automated safety notification from Tagify. If you need to deactivate or update your tag, use your private management link.
                </p>
            </div>
        `;

        if (transporter) {
            await transporter.sendMail({
                from: process.env.SMTP_FROM || '"Tagify Alerts" <no-reply@tagify.local>',
                to: profile.email,
                subject,
                html
            });
            console.log(`[Notification] Sent scan email to: ${profile.email}`);
        } else {
            console.log(`[Notification - Mock] Scan alert for ${profile.token} -> to: ${profile.email}`);
        }

        // Update last notified timestamp in DB
        await UserRepository.updateLastNotified(profile.id);

        await LogRepository.log({
            level: 'info',
            message: `Scan notification sent for QR ${profile.token}`,
            context: { email: profile.email, vehicle: profile.vehicle_number }
        });
    } catch (err) {
        console.error('[Notification] Error sending scan alert:', err.message);
        await LogRepository.log({
            level: 'warn',
            message: `Failed to send scan email for QR ${profile.token}`,
            context: { error: err.message }
        });
    }
}

async function sendRecoveryEmail(email, manageUrl, recoveryCode) {
    try {
        const subject = `🔑 [Tagify] Your Private QR Management Link & Recovery Code`;
        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f19; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 540px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="background: #6366f1; color: #fff; font-weight: 800; padding: 6px 14px; border-radius: 8px; font-size: 14px; letter-spacing: 1px;">TAGIFY ACCESS RECOVERY</span>
                </div>
                <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">Here is your Private Management Link</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6;">
                    You requested recovery of your Tagify emergency QR profile. Because Tagify is completely login-free, this secret link grants direct access to manage your tag:
                </p>
                <div style="text-align: center; margin: 24px 0;">
                    <a href="${manageUrl}" style="background: #3b82f6; color: #ffffff; font-weight: 700; text-decoration: none; padding: 12px 24px; border-radius: 8px; display: inline-block;">
                        Open Tag Management Page
                    </a>
                </div>
                <p style="font-size: 12px; color: #64748b; word-break: break-all;">
                    Or copy this URL directly: <br>
                    <a href="${manageUrl}" style="color: #60a5fa;">${manageUrl}</a>
                </p>
                ${recoveryCode ? `
                    <div style="background: #141c2e; border: 1px dashed #3b82f6; padding: 12px; border-radius: 8px; margin-top: 16px;">
                        <span style="font-size: 12px; color: #94a3b8;">Your Offline Recovery Code:</span>
                        <div style="font-size: 16px; font-weight: 700; color: #93c5fd; letter-spacing: 1.5px; margin-top: 4px;">${recoveryCode}</div>
                    </div>
                ` : ''}
                <p style="color: #94a3b8; font-size: 12px; margin-top: 20px;">
                    ⚠️ Keep this email safe. Anyone with your private management link can edit or deactivate your emergency QR code.
                </p>
            </div>
        `;

        if (transporter) {
            await transporter.sendMail({
                from: process.env.SMTP_FROM || '"Tagify Support" <no-reply@tagify.local>',
                to: email,
                subject,
                html
            });
            console.log(`[Notification] Recovery email sent to: ${email}`);
        } else {
            console.log(`[Notification - Mock] Recovery email for ${email} -> Manage URL: ${manageUrl}`);
        }

        await LogRepository.log({
            level: 'info',
            message: `Recovery email sent to ${email}`,
            context: { email }
        });
        return true;
    } catch (err) {
        console.error('[Notification] Error sending recovery email:', err.message);
        return false;
    }
}

async function sendPasswordResetEmail(email, resetUrl) {
    try {
        const subject = `🔒 [Tagify] Password Reset Request`;
        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f19; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 540px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="background: #3b82f6; color: #fff; font-weight: 800; padding: 6px 14px; border-radius: 8px; font-size: 14px; letter-spacing: 1px;">TAGIFY SECURITY</span>
                </div>
                <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">Reset Your Account Password</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6;">
                    We received a request to reset the password for your Tagify account. Click the button below to choose a new password. This link is valid for 1 hour.
                </p>
                <div style="text-align: center; margin: 24px 0;">
                    <a href="${resetUrl}" style="background: #3b82f6; color: #ffffff; font-weight: 700; text-decoration: none; padding: 12px 24px; border-radius: 8px; display: inline-block;">
                        Reset Password
                    </a>
                </div>
                <p style="font-size: 12px; color: #64748b; word-break: break-all;">
                    Or copy this link into your browser: <br>
                    <a href="${resetUrl}" style="color: #60a5fa;">${resetUrl}</a>
                </p>
                <p style="color: #94a3b8; font-size: 12px; margin-top: 20px;">
                    If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
                </p>
            </div>
        `;

        if (transporter) {
            await transporter.sendMail({
                from: process.env.SMTP_FROM || '"Tagify Security" <no-reply@tagify.local>',
                to: email,
                subject,
                html
            });
            console.log(`[Notification] Password reset email sent to: ${email}`);
        } else {
            console.log(`[Notification - Mock] Password reset email for ${email} -> Reset URL: ${resetUrl}`);
        }

        await LogRepository.log({
            level: 'info',
            message: `Password reset email dispatched to ${email}`
        });
        return true;
    } catch (err) {
        console.error('[Notification] Error sending password reset email:', err.message);
        return false;
    }
}

module.exports = {
    sendScanNotification,
    sendRecoveryEmail,
    sendPasswordResetEmail
};
