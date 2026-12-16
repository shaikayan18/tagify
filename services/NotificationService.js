const nodemailer = require('nodemailer');
const { Resend } = require('resend');
const db = require('../db/db');
const UserRepository = require('../repositories/UserRepository');
const LogRepository = require('../repositories/LogRepository');

/**
 * Notification Service for Tagify.
 * Primary transactional email provider: Resend API (RESEND_API_KEY, EMAIL_FROM).
 * Falls back to Nodemailer SMTP when RESEND_API_KEY is not configured.
 */

// Rate limit: at most 1 email alert per 10 minutes (600,000 ms) per QR code
const SCAN_NOTIFICATION_COOLDOWN_MS = 10 * 60 * 1000;

let customResendFactory = null;
function setResendClientForTest(factory) {
    customResendFactory = factory;
}

function getEmailFrom() {
    return (process.env.EMAIL_FROM || process.env.SMTP_FROM || 'Tagify <no-reply@tagify.website>').trim();
}

function classifyResendError(errObj) {
    const status = errObj && (errObj.statusCode || errObj.status);
    const rawMsg = String((errObj && errObj.message) || 'Email delivery failed');
    const lower = rawMsg.toLowerCase();

    if (status === 401 || lower.includes('api key') || lower.includes('unauthorized')) {
        return { statusCode: 502, error: 'Email service authentication failed. Please check RESEND_API_KEY.' };
    }
    if (status === 403 || lower.includes('domain') || lower.includes('not verified')) {
        return { statusCode: 502, error: 'Sender domain is not verified in Resend. Please verify EMAIL_FROM DNS records.' };
    }
    if (status === 429 || lower.includes('rate limit') || lower.includes('too many')) {
        return { statusCode: 429, error: 'Email service rate limit reached. Please wait a moment and try again.' };
    }
    if (status === 422 || lower.includes('invalid') && lower.includes('email')) {
        return { statusCode: 400, error: 'Invalid recipient email address.' };
    }
    return { statusCode: 502, error: 'Unable to send verification email right now. Please try again.' };
}

async function dispatchEmail({ to, subject, html, text, replyTo }) {
    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    if (customResendFactory || apiKey) {
        try {
            const client = customResendFactory ? customResendFactory() : new Resend(apiKey);
            const payload = {
                from: getEmailFrom(),
                to: Array.isArray(to) ? to : [to],
                subject,
                html,
                ...(text ? { text } : {}),
                ...(replyTo ? { replyTo } : {})
            };
            const result = await client.emails.send(payload);
            if (result && result.error) {
                const classified = classifyResendError(result.error);
                console.error('[Notification - Resend] Delivery error:', result.error.name || 'ResendError', result.error.message);
                return { sent: false, provider: 'resend', ...classified };
            }
            return { sent: true, provider: 'resend', id: result && result.data ? result.data.id : null };
        } catch (err) {
            const classified = classifyResendError(err);
            console.error('[Notification - Resend] Network/API failure:', err.message);
            return { sent: false, provider: 'resend', ...classified };
        }
    }

    const activeTransporter = createTransporter();
    if (activeTransporter) {
        try {
            const info = await activeTransporter.sendMail({
                from: getEmailFrom(),
                to,
                subject,
                ...(text ? { text } : {}),
                ...(replyTo ? { replyTo } : {}),
                html
            });
            return { sent: true, provider: 'smtp', id: info && info.messageId ? info.messageId : null };
        } catch (err) {
            console.error('[Notification - SMTP] Delivery failure:', err.code || 'SMTP_ERR', err.message);
            return { sent: false, provider: 'smtp', statusCode: 502, error: 'Unable to send email right now. Please try again.' };
        }
    }

    return {
        sent: false,
        unconfigured: true,
        statusCode: 503,
        error: 'Email service is not configured. Please set RESEND_API_KEY and EMAIL_FROM.'
    };
}

function createTransporter() {
    const host = (process.env.SMTP_HOST || '').trim();
    const port = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 587;
    const user = (process.env.SMTP_USER || '').trim();
    const rawPass = process.env.SMTP_PASS || '';
    const pass = host.toLowerCase().includes('gmail') ? rawPass.replace(/\s+/g, '') : rawPass.trim();
    const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;

    if (host && user && pass) {
        return nodemailer.createTransport({
            host,
            port,
            secure,
            auth: { user, pass },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 15000
        });
    }
    return null;
}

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

        const res = await dispatchEmail({
            to: profile.email,
            subject,
            html
        });
        if (res.sent) {
            console.log(`[Notification - ${res.provider}] Sent scan email to: ${profile.email}`);
        } else {
            console.warn(`[Notification] Scan alert email skipped/failed for ${profile.email}: ${res.error}`);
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

        const res = await dispatchEmail({
            to: email,
            subject,
            html
        });
        if (!res.sent) {
            console.warn(`[Notification] Recovery email failed for ${email}: ${res.error}`);
            return false;
        }
        console.log(`[Notification - ${res.provider}] Recovery email sent to: ${email}`);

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

        const res = await dispatchEmail({
            to: email,
            subject,
            html
        });
        if (!res.sent) {
            console.warn(`[Notification] Password reset email failed for ${email}: ${res.error}`);
            return false;
        }
        console.log(`[Notification - ${res.provider}] Password reset email sent to: ${email}`);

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

function sanitizeHeader(value) {
    return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

/**
 * Send Contact Us inquiry to the configured Tagify recipient via Resend (primary) or SMTP fallback.
 * Fails explicitly if email delivery is unconfigured or rejects delivery so UI never shows false success.
 */
async function sendContactEmail({ name, email, subject, category = 'General Question', message }) {
    const receiver = (process.env.CONTACT_RECEIVER || 'heshaikayanro@gmail.com').trim();
    const cleanName = sanitizeHeader(name);
    const cleanEmail = sanitizeHeader(email);
    const cleanSubject = sanitizeHeader(subject);
    const cleanCategory = sanitizeHeader(category || 'General Question');
    const cleanMessage = String(message || '').trim();

    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b1120; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 580px; margin: 0 auto; border: 1px solid #1e293b;">
            <div style="margin-bottom: 18px;">
                <span style="background: #3867ff; color: #fff; font-weight: 800; padding: 6px 12px; border-radius: 8px; font-size: 13px; letter-spacing: 0.8px;">TAGIFY CONTACT US</span>
            </div>
            <h2 style="color: #ffffff; font-size: 18px; margin: 0 0 12px;">New Contact Form Message</h2>
            <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 16px;">
                <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Name:</strong> ${escapeHtml(cleanName)}</p>
                <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Email:</strong> ${escapeHtml(cleanEmail)}</p>
                <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Category:</strong> ${escapeHtml(cleanCategory)}</p>
                <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Subject:</strong> ${escapeHtml(cleanSubject)}</p>
            </div>
            <div style="background: #0f172a; border: 1px solid #263348; border-radius: 10px; padding: 14px;">
                <p style="margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8;">Message</p>
                <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #f1f5f9; white-space: pre-wrap;">${escapeHtml(cleanMessage)}</p>
            </div>
        </div>
    `;

    const res = await dispatchEmail({
        to: receiver,
        replyTo: cleanEmail,
        subject: `[Tagify - ${cleanCategory}] ${cleanSubject}`,
        text: `Name: ${cleanName}\nEmail: ${cleanEmail}\nCategory: ${cleanCategory}\nSubject: ${cleanSubject}\n\nMessage:\n${cleanMessage}`,
        html
    });

    if (!res.sent) {
        await LogRepository.log({
            level: 'error',
            message: `Contact email delivery failed for ${cleanEmail}`,
            context: { provider: res.provider || 'none', error: res.error }
        });
        const deliveryErr = new Error(
            res.statusCode === 503
                ? `Email delivery is currently unavailable. Please contact us directly at ${receiver} or 8694082378.`
                : `We could not send your message right now. Please try again in a moment or contact ${receiver}.`
        );
        deliveryErr.status = res.statusCode || 502;
        throw deliveryErr;
    }

    await LogRepository.log({
        level: 'info',
        message: `Contact email sent from ${cleanEmail} [${cleanCategory}] (${cleanSubject})`,
        context: { messageId: res.id || null, provider: res.provider, to: receiver }
    });

    return { accepted: true };
}

/**
 * Send 6-digit email verification OTP via Resend (primary) or SMTP fallback.
 * Returns { sent, error, statusCode } — never fakes success on delivery failure.
 */
async function sendGuestOtpEmail(email, otp) {
    try {
        const subject = `🔐 [Tagify] Your Verification Code: ${otp}`;
        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f19; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 520px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="text-align: center; margin-bottom: 18px;">
                    <span style="background: #3867ff; color: #fff; font-weight: 800; padding: 6px 14px; border-radius: 8px; font-size: 13px; letter-spacing: 1px;">TAGIFY VERIFICATION</span>
                </div>
                <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">Verify Your Email Address</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6;">
                    Enter this 6-digit verification code to continue generating your Tagify emergency QR code. This code expires in 5 minutes.
                </p>
                <div style="background: #141c2e; border: 1px solid #3867ff; padding: 16px; border-radius: 10px; text-align: center; margin: 20px 0;">
                    <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #ffffff;">${otp}</span>
                </div>
                <p style="color: #64748b; font-size: 12px; margin: 0;">
                    If you did not request this code, you can safely ignore this email.
                </p>
            </div>
        `;

        const res = await dispatchEmail({
            to: email,
            subject,
            text: `Your Tagify email verification code is: ${otp} (expires in 5 minutes).`,
            html
        });

        if (!res.sent) {
            await LogRepository.log({
                level: 'error',
                message: `Guest OTP email delivery failed for ${email}`,
                context: { provider: res.provider || 'none', error: res.error }
            });
            return { sent: false, error: res.error, statusCode: res.statusCode || 502 };
        }

        console.log(`[Notification - ${res.provider}] Guest OTP email sent to: ${email}`);
        await LogRepository.log({
            level: 'info',
            message: `Guest verification OTP dispatched to ${email}`,
            context: { provider: res.provider }
        });
        return { sent: true, provider: res.provider };
    } catch (err) {
        console.error('[Notification] Error sending guest OTP email:', err.message);
        return { sent: false, error: 'Unable to send verification email right now.', statusCode: 502 };
    }
}

function formatInr(paise) {
    return `₹${(Number(paise || 0) / 100).toFixed(2).replace(/\.00$/, '')}`;
}

function formatAddressHtml(addr) {
    if (!addr) return '';
    const parts = [
        addr.house_building,
        addr.street_area,
        addr.landmark ? `Near ${addr.landmark}` : '',
        `${addr.city}, ${addr.state} - ${addr.pin_code}`
    ].filter(Boolean);
    return escapeHtml(parts.join(', '));
}

/**
 * Atomically claim a notification slot in MySQL so each (order_id, notification_type)
 * is sent at most once across webhook retries, API retries, and multiple instances.
 */
async function claimOrderNotification(orderId, notificationType, recipientEmail, { allowRetry = false } = {}) {
    try {
        await db.pool.query(
            `INSERT INTO order_notifications (order_id, notification_type, recipient_email, status)
             VALUES (?, ?, ?, 'sending')`,
            [orderId, notificationType, recipientEmail]
        );
        return true;
    } catch (err) {
        if (err && err.code === 'ER_DUP_ENTRY') {
            if (allowRetry) {
                const [upd] = await db.pool.query(
                    `UPDATE order_notifications
                     SET status = 'sending', recipient_email = ?
                     WHERE order_id = ? AND notification_type = ? AND status = 'failed'`,
                    [recipientEmail, orderId, notificationType]
                );
                return upd.affectedRows === 1;
            }
            return false;
        }
        throw err;
    }
}

async function finalizeOrderNotification(orderId, notificationType, res) {
    if (res && res.sent) {
        await db.pool.query(
            `UPDATE order_notifications
             SET status = 'sent', sent_at = NOW(), last_error = NULL
             WHERE order_id = ? AND notification_type = ?`,
            [orderId, notificationType]
        );
    } else {
        await db.pool.query(
            `UPDATE order_notifications
             SET status = 'failed', last_error = ?
             WHERE order_id = ? AND notification_type = ?`,
            [(res && res.error) || 'Email delivery failed', orderId, notificationType]
        );
    }
}

/**
 * Email 1 – Order Placed: Sent to customer only after verified payment.
 * Guarded by DB-level idempotency (CUSTOMER_ORDER_PLACED).
 */
async function sendOrderConfirmationEmail(order, { allowRetry = false } = {}) {
    const notificationType = 'CUSTOMER_ORDER_PLACED';
    try {
        if (!order || !order.id || !order.customer_email) {
            return { sent: false, skipped: true };
        }
        const claimed = await claimOrderNotification(order.id, notificationType, order.customer_email, { allowRetry });
        if (!claimed) {
            return { sent: false, skipped: true, duplicate: true };
        }

        const item = order.items && order.items[0];
        const qty = item ? item.quantity : '-';
        const productName = item ? item.product_name_snapshot : 'Tagify QR Safety Stickers';
        const qrLabel = item && item.qr_label_snapshot ? item.qr_label_snapshot : 'Standard Tagify QR Stickers';
        const amountPaid = formatInr(order.total_paise);
        const latestPay = order.payments && order.payments[0];
        const methodDisplay = latestPay && latestPay.method ? `Razorpay (${String(latestPay.method).toUpperCase()})` : 'Razorpay Online';
        const addressText = formatAddressHtml(order.address);
        const formattedDate = new Date(order.paid_at || order.created_at || Date.now()).toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: 'Asia/Kolkata'
        });
        const frontendUrl = (process.env.FRONTEND_URL || 'https://tagify.website').replace(/\/$/, '');
        const trackUrl = `${frontendUrl}/track-order?order=${encodeURIComponent(order.order_number)}`;
        const subject = 'Your Tagify Order Has Been Placed Successfully!';

        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b1120; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 560px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="margin-bottom: 16px;">
                    <span style="background: #16a36a; color: #fff; font-weight: 800; padding: 6px 12px; border-radius: 8px; font-size: 13px; letter-spacing: 0.8px;">ORDER PLACED</span>
                </div>
                <h2 style="color: #ffffff; font-size: 19px; margin: 0 0 10px;">Your Tagify Order Has Been Placed Successfully!</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">
                    Hi ${escapeHtml(order.customer_name)}, your order has been received successfully. We will notify you when it is shipped and delivered.
                </p>
                <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Order ID:</strong> ${escapeHtml(order.order_number)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Order Date:</strong> ${escapeHtml(formattedDate)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Product:</strong> ${escapeHtml(productName)} (${escapeHtml(qrLabel)})</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Quantity:</strong> ${qty} Pieces</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Total Amount:</strong> ${escapeHtml(amountPaid)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Payment:</strong> ${escapeHtml(methodDisplay)} &bull; ${escapeHtml(order.payment_status || 'PAID')}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #86efac;"><strong>Order Status:</strong> Order Placed</p>
                </div>
                <div style="background: #0f172a; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 16px;">
                    <p style="margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8;">Delivery Address</p>
                    <p style="margin: 0; font-size: 14px; color: #f1f5f9;">${addressText}</p>
                </div>
                <div style="text-align: center;">
                    <a href="${trackUrl}" style="background: #3867ff; color: #ffffff; font-weight: 700; text-decoration: none; padding: 11px 22px; border-radius: 8px; display: inline-block; font-size: 14px;">
                        Track Your Order &rarr;
                    </a>
                </div>
            </div>
        `;

        const res = await dispatchEmail({
            to: order.customer_email,
            subject,
            text: `Hi ${order.customer_name},\n\nYour order has been received successfully. We will notify you when it is shipped and delivered.\n\nOrder ID: ${order.order_number}\nOrder Date: ${formattedDate}\nProduct: ${productName} (${qrLabel})\nQuantity: ${qty} Pieces\nTotal: ${amountPaid}\nPayment: ${methodDisplay} (${order.payment_status || 'PAID'})\nOrder Status: Order Placed\nDelivery Address: ${addressText}\nTrack Order: ${trackUrl}`,
            html
        });
        await finalizeOrderNotification(order.id, notificationType, res);
        if (!res.sent) {
            return { sent: false, error: res.error };
        }
        console.log(`[Notification - ${res.provider}] Order confirmation email sent to ${order.customer_email} (${order.order_number})`);
        return { sent: true };
    } catch (err) {
        console.error('[Notification] Order confirmation email failed:', err.message);
        try { await finalizeOrderNotification(order.id, notificationType, { sent: false, error: err.message }); } catch (_) {}
        return { sent: false, error: err.message };
    }
}

/**
 * Email 2 (Shipped) & Email 3 (Delivered) customer notifications.
 * Confirmed and Shipping do NOT send customer emails.
 * Guarded by DB-level idempotency (CUSTOMER_SHIPPED / CUSTOMER_DELIVERED).
 */
async function sendOrderStatusEmail(order, newStatus) {
    if (!['SHIPPED', 'DELIVERED'].includes(newStatus)) return { sent: false, skipped: true };
    const notificationType = newStatus === 'DELIVERED' ? 'CUSTOMER_DELIVERED' : 'CUSTOMER_SHIPPED';
    try {
        if (!order || !order.id || !order.customer_email) {
            return { sent: false, skipped: true };
        }
        const claimed = await claimOrderNotification(order.id, notificationType, order.customer_email);
        if (!claimed) {
            return { sent: false, skipped: true, duplicate: true };
        }

        const isDelivered = newStatus === 'DELIVERED';
        const subject = isDelivered
            ? 'Your Tagify Order Has Been Delivered!'
            : 'Your Tagify Order Has Been Shipped!';
        const leadMessage = isDelivered
            ? 'Your Tagify order has been successfully delivered. Thank you for choosing Tagify!'
            : 'Good news! Your Tagify order has been shipped and is on its way to you.';

        const item = order.items && order.items[0];
        const qty = item ? item.quantity : '-';
        const productName = item ? item.product_name_snapshot : 'Tagify QR Safety Stickers';
        const courier = order.shipment && order.shipment.courier_name ? order.shipment.courier_name : null;
        const tracking = order.shipment && order.shipment.tracking_number ? order.shipment.tracking_number : null;
        const frontendUrl = (process.env.FRONTEND_URL || 'https://tagify.website').replace(/\/$/, '');
        const trackUrl = `${frontendUrl}/track-order?order=${encodeURIComponent(order.order_number)}`;

        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b1120; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 560px; margin: 0 auto; border: 1px solid #1e293b;">
                <span style="background: ${isDelivered ? '#16a36a' : '#3867ff'}; color: #fff; font-weight: 800; padding: 6px 12px; border-radius: 8px; font-size: 13px;">${isDelivered ? 'ORDER DELIVERED' : 'ORDER SHIPPED'}</span>
                <h2 style="color: #ffffff; font-size: 19px; margin: 16px 0 10px;">${escapeHtml(subject)}</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6; margin: 0 0 14px;">${escapeHtml(leadMessage)}</p>
                <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 16px;">
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Order ID:</strong> ${escapeHtml(order.order_number)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Product:</strong> ${escapeHtml(productName)} (${qty} Pieces)</p>
                    ${courier ? `<p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Courier:</strong> ${escapeHtml(courier)}</p>` : ''}
                    ${tracking ? `<p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Tracking Number:</strong> ${escapeHtml(tracking)}</p>` : ''}
                </div>
                <div style="text-align: center;">
                    <a href="${trackUrl}" style="background: #3867ff; color: #ffffff; font-weight: 700; text-decoration: none; padding: 10px 20px; border-radius: 8px; display: inline-block; font-size: 14px;">
                        View Order Status &rarr;
                    </a>
                </div>
            </div>
        `;

        const res = await dispatchEmail({
            to: order.customer_email,
            subject,
            text: `${leadMessage}\n\nOrder ID: ${order.order_number}\nProduct: ${productName} (${qty} Pieces)${courier ? `\nCourier: ${courier}` : ''}${tracking ? `\nTracking Number: ${tracking}` : ''}\nTrack Order: ${trackUrl}`,
            html
        });
        await finalizeOrderNotification(order.id, notificationType, res);
        if (!res.sent) {
            return { sent: false, error: res.error };
        }
        return { sent: true };
    } catch (err) {
        console.error('[Notification] Order status email failed:', err.message);
        try { await finalizeOrderNotification(order.id, notificationType, { sent: false, error: err.message }); } catch (_) {}
        return { sent: false, error: err.message };
    }
}

const notifiedRegistrationAccountIds = new Set();
const notifiedOrderIds = new Set();

/**
 * Notify Tagify admin asynchronously when a brand-new user account is created.
 * Deduplicates by accountId, uses Resend (EMAIL_FROM), and never throws to callers.
 */
async function sendAdminNewUserNotification({ accountId, name, email, registeredAt = new Date(), registrationType = 'Normal Registration' }) {
    try {
        if (accountId && notifiedRegistrationAccountIds.has(accountId)) {
            return { sent: false, skipped: true, reason: 'duplicate' };
        }
        if (accountId) {
            notifiedRegistrationAccountIds.add(accountId);
            if (notifiedRegistrationAccountIds.size > 1000) {
                const firstKey = notifiedRegistrationAccountIds.values().next().value;
                notifiedRegistrationAccountIds.delete(firstKey);
            }
        }

        const receiver = (process.env.CONTACT_RECEIVER || 'heshaikayanro@gmail.com').trim();
        const subject = 'New User Registration – Tagify';
        const displayName = (name && String(name).trim()) || 'Not provided';
        const formattedTime = new Date(registeredAt).toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'medium',
            timeZone: 'Asia/Kolkata'
        });

        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b1120; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 560px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="margin-bottom: 16px;">
                    <span style="background: #3867ff; color: #fff; font-weight: 800; padding: 6px 12px; border-radius: 8px; font-size: 13px; letter-spacing: 0.8px;">TAGIFY ADMIN ALERT</span>
                </div>
                <h2 style="color: #ffffff; font-size: 18px; margin: 0 0 12px;">New User Registration</h2>
                <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px;">
                    <p style="margin: 5px 0; font-size: 14px; color: #cbd5e1;"><strong>Name:</strong> ${escapeHtml(displayName)}</p>
                    <p style="margin: 5px 0; font-size: 14px; color: #cbd5e1;"><strong>Email:</strong> ${escapeHtml(email)}</p>
                    <p style="margin: 5px 0; font-size: 14px; color: #cbd5e1;"><strong>Registered At:</strong> ${escapeHtml(formattedTime)}</p>
                    <p style="margin: 5px 0; font-size: 14px; color: #cbd5e1;"><strong>Registration Type:</strong> ${escapeHtml(registrationType)}</p>
                </div>
            </div>
        `;

        const res = await dispatchEmail({
            to: receiver,
            subject,
            text: `New User Registration – Tagify\n\nName: ${displayName}\nEmail: ${email}\nRegistered At: ${formattedTime}\nRegistration Type: ${registrationType}`,
            html
        });

        if (!res.sent) {
            console.warn(`[Notification] Admin registration alert failed for ${email}: ${res.error}`);
            await LogRepository.log({
                level: 'warn',
                message: `Admin registration notification failed for ${email}`,
                context: { accountId, error: res.error }
            });
            return { sent: false, error: res.error };
        }

        console.log(`[Notification - ${res.provider}] Admin registration alert sent for ${email}`);
        return { sent: true, provider: res.provider };
    } catch (err) {
        console.error('[Notification] Error sending admin registration notification:', err.message);
        return { sent: false, error: err.message };
    }
}

/**
 * Notify Tagify admin asynchronously when a new QR sticker order is confirmed PAID.
 * Guarded by DB-level idempotency (ADMIN_ORDER_PLACED) so webhook retries or
 * server restarts never trigger duplicate admin emails.
 */
async function sendAdminNewOrderNotification(order, { paymentMethod = null } = {}) {
    const notificationType = 'ADMIN_ORDER_PLACED';
    try {
        if (!order || !order.id) return { sent: false, skipped: true };
        const receiver = (process.env.CONTACT_RECEIVER || 'heshaikayanro@gmail.com').trim();
        const claimed = await claimOrderNotification(order.id, notificationType, receiver);
        if (!claimed) {
            return { sent: false, skipped: true, duplicate: true };
        }
        const frontendUrl = (process.env.FRONTEND_URL || 'https://tagify.website').replace(/\/$/, '');
        const adminUrl = `${frontendUrl}/admin`;
        const subject = 'New QR Sticker Order Received – Tagify';

        const item = order.items && order.items[0];
        const qty = item ? item.quantity : '-';
        const productName = item ? item.product_name_snapshot : 'Tagify QR Safety Stickers';
        const stickerCategory = item && item.qr_label_snapshot ? item.qr_label_snapshot : productName;
        const amountPaid = formatInr(order.total_paise);
        const latestPay = order.payments && order.payments[0];
        const rawMethod = paymentMethod || (latestPay && latestPay.method) || null;
        const methodDisplay = rawMethod ? `Razorpay (${String(rawMethod).toUpperCase()})` : 'Razorpay Online';
        const paymentStatus = order.payment_status || 'PAID';

        const addr = order.address;
        const plainAddress = addr
            ? [addr.house_building, addr.street_area, addr.landmark ? `Near ${addr.landmark}` : '', `${addr.city}, ${addr.state} - ${addr.pin_code}`].filter(Boolean).join(', ')
            : 'N/A';
        const addressHtml = addr ? formatAddressHtml(addr) : 'N/A';

        const customerPhone = order.customer_mobile || order.customer_phone || 'Not provided';
        const formattedTime = new Date(order.paid_at || order.created_at || Date.now()).toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'medium',
            timeZone: 'Asia/Kolkata'
        });

        const html = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b1120; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 580px; margin: 0 auto; border: 1px solid #1e293b;">
                <div style="margin-bottom: 14px;">
                    <span style="background: #16a36a; color: #fff; font-weight: 800; padding: 6px 12px; border-radius: 8px; font-size: 13px; letter-spacing: 0.8px;">NEW ORDER RECEIVED!</span>
                </div>
                <h2 style="color: #ffffff; font-size: 19px; margin: 0 0 8px;">A customer has placed a new order on Tagify.</h2>
                <p style="color: #94a3b8; font-size: 13px; margin: 0 0 16px;">Order Date: ${escapeHtml(formattedTime)}</p>

                <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Order ID:</strong> ${escapeHtml(order.order_number)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Customer:</strong> ${escapeHtml(order.customer_name)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Email:</strong> ${escapeHtml(order.customer_email)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Phone:</strong> ${escapeHtml(customerPhone)}</p>
                </div>

                <div style="background: #111b2e; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 14px;">
                    <p style="margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8;">Order Details</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Sticker / Category:</strong> ${escapeHtml(stickerCategory)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Quantity:</strong> ${qty} Pieces</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Total:</strong> ${escapeHtml(amountPaid)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #cbd5e1;"><strong>Payment Method:</strong> ${escapeHtml(methodDisplay)}</p>
                    <p style="margin: 4px 0; font-size: 14px; color: #86efac;"><strong>Payment Status:</strong> ${escapeHtml(paymentStatus)}</p>
                </div>

                <div style="background: #0f172a; border: 1px solid #263348; border-radius: 10px; padding: 14px; margin-bottom: 18px;">
                    <p style="margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8;">Delivery Address</p>
                    <p style="margin: 0; font-size: 14px; color: #f1f5f9;">${addressHtml}</p>
                </div>

                <div style="text-align: center;">
                    <a href="${adminUrl}" style="background: #3867ff; color: #ffffff; font-weight: 700; text-decoration: none; padding: 11px 22px; border-radius: 8px; display: inline-block; font-size: 14px;">
                        Open Admin Orders Dashboard &rarr;
                    </a>
                </div>
            </div>
        `;

        const text = [
            'NEW ORDER RECEIVED!',
            'A customer has placed a new order on Tagify.',
            '',
            `Order ID: ${order.order_number}`,
            `Customer: ${order.customer_name}`,
            `Email: ${order.customer_email}`,
            `Phone: ${customerPhone}`,
            `Order Date: ${formattedTime}`,
            '',
            'Order Details:',
            `Sticker / Category: ${stickerCategory}`,
            `Quantity: ${qty} Pieces`,
            `Total: ${amountPaid}`,
            `Payment Method: ${methodDisplay}`,
            `Payment Status: ${paymentStatus}`,
            `Delivery Address: ${plainAddress}`,
            '',
            `Manage Order: ${adminUrl}`
        ].join('\n');

        const res = await dispatchEmail({
            to: receiver,
            subject,
            text,
            html
        });
        await finalizeOrderNotification(order.id, notificationType, res);

        if (!res.sent) {
            console.warn(`[Notification] Admin order alert failed for ${order.order_number}: ${res.error}`);
            await LogRepository.log({
                level: 'warn',
                message: `Admin order notification failed for ${order.order_number}`,
                context: { orderId: order.id, error: res.error }
            });
            return { sent: false, error: res.error };
        }

        console.log(`[Notification - ${res.provider}] Admin order alert sent for ${order.order_number}`);
        return { sent: true, provider: res.provider };
    } catch (err) {
        console.error('[Notification] Error sending admin order notification:', err.message);
        try { await finalizeOrderNotification(order.id, notificationType, { sent: false, error: err.message }); } catch (_) {}
        return { sent: false, error: err.message };
    }
}

module.exports = {
    setResendClientForTest,
    sendScanNotification,
    sendRecoveryEmail,
    sendPasswordResetEmail,
    sendContactEmail,
    sendGuestOtpEmail,
    sendOrderConfirmationEmail,
    sendOrderStatusEmail,
    sendAdminNewUserNotification,
    sendAdminNewOrderNotification
};
