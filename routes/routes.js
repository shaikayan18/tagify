const express = require('express');
const orderRoutes = require('./orderRoutes');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const adminAuth = require('../middleware/adminAuth');
const { customerAuth, optionalCustomerAuth } = require('../middleware/customerAuth');
const {
    registerQRSchema,
    sendOtpSchema,
    verifyOtpSchema,
    updateProfileSchema,
    updateStatusSchema,
    reportSchema,
    recoverCodeSchema,
    recoverEmailSchema,
    adminLoginSchema,
    registerCustomerSchema,
    loginCustomerSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    updateAccountSchema,
    deleteAccountSchema,
    claimQRSchema,
    supportSchema,
    contactSchema,
} = require('../validators/schemas');
const UserService = require('../services/UserService');
const AdminService = require('../services/AdminService');
const QRService = require('../services/QRService');
const AuthService = require('../services/AuthService');
const CustomerService = require('../services/CustomerService');
const NotificationService = require('../services/NotificationService');
const UserRepository = require('../repositories/UserRepository');
const LogRepository = require('../repositories/LogRepository');
const { resolveBaseUrl } = require('../utils/network');
const { ok, created, fail, notFound } = require('../utils/response');

// ── Rate Limiters ──────────────────────────────────────────────────────────
const scanLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please wait a moment.' }
});

const generateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Tag generation limit reached. Please try again later.' }
});

const manageLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false
});

const recoverLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many recovery attempts. Please try again later.' }
});

const adminLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many login attempts. Account temporarily locked.' }
});

const otpLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many verification attempts. Please try again later.' }
});

// ════════════════════════════════════════════════════════════════════════════
// 1. PUBLIC QR GENERATION, GUEST OTP & SCAN ENDPOINTS
// ════════════════════════════════════════════════════════════════════════════

// POST /api/guest/send-otp – Send email verification OTP for guest QR generation
router.post('/guest/send-otp', otpLimiter, validate(sendOtpSchema), async (req, res, next) => {
    try {
        const result = await UserService.sendGuestOtp(req.body.email);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/guest/verify-otp – Verify guest email OTP and return verification token
router.post('/guest/verify-otp', otpLimiter, validate(verifyOtpSchema), async (req, res, next) => {
    try {
        const result = await UserService.verifyGuestOtp(req.body.email, req.body.otp);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/register – Create a new login-free QR emergency tag (optionally linked to account)
router.post('/register', generateLimiter, optionalCustomerAuth, validate(registerQRSchema), async (req, res, next) => {
    try {
        const ownerId = req.user ? req.user.id : null;
        const result = await UserService.register(req.body, ownerId);
        return created(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/u/:token — Public profile scan (privacy-first, no phone numbers exposed)
router.get('/u/:token', scanLimiter, async (req, res, next) => {
    try {
        const profile = await UserService.getPublicProfile(req.params.token, req);
        if (!profile) {
            return notFound(res, 'QR tag not found or has been deleted');
        }
        return ok(res, profile);
    } catch (err) {
        next(err);
    }
});

// GET /api/call/:token/:index — Privacy-preserving phone redirect (1: primary, 2: backup 1, 3: backup 2)
router.get('/call/:token/:index', scanLimiter, async (req, res, next) => {
    try {
        const phone = await UserService.getPhoneForCall(req.params.token, req.params.index);
        res.redirect(`tel:${phone}`);
    } catch (err) {
        next(err);
    }
});

// POST /api/report — Public abuse / misuse report
router.post('/report', scanLimiter, validate(reportSchema), async (req, res, next) => {
    try {
        const { token, reason, details } = req.body;
        const result = await UserService.reportAbuse(token, reason, details);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/recover/code — Recover management link via offline recovery code
router.post('/recover/code', recoverLimiter, validate(recoverCodeSchema), async (req, res, next) => {
    try {
        const result = await UserService.recoverViaCode(req.body.recovery_code);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/recover/email — Recover management link via registered email
router.post('/recover/email', recoverLimiter, validate(recoverEmailSchema), async (req, res, next) => {
    try {
        const result = await UserService.recoverViaEmail(req.body.email);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// ════════════════════════════════════════════════════════════════════════════
// 2. AUTHENTICATED RECOVERY & MANAGEMENT ENDPOINTS
// ════════════════════════════════════════════════════════════════════════════

// GET /api/recovery/:token — Validate recovery token & preview QR ONLY after login
router.get('/recovery/:token', manageLimiter, customerAuth, async (req, res, next) => {
    try {
        const preview = await CustomerService.previewRecoveryQR(req.user.id, req.params.token);
        return ok(res, preview);
    } catch (err) {
        next(err);
    }
});

// POST /api/recovery/:token/claim — Atomically claim QR into authenticated account & rotate token
router.post('/recovery/:token/claim', manageLimiter, customerAuth, async (req, res, next) => {
    try {
        const result = await CustomerService.claimQR(req.user.id, req.params.token);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/manage/:manageToken — Requires customer authentication (never expose before auth)
router.get('/manage/:manageToken', manageLimiter, customerAuth, async (req, res, next) => {
    try {
        const profile = await UserService.getPrivateProfile(req.params.manageToken);
        return ok(res, profile);
    } catch (err) {
        next(err);
    }
});

// PUT /api/manage/:manageToken — Edit vehicle info and contact details (authenticated)
router.put('/manage/:manageToken', manageLimiter, customerAuth, validate(updateProfileSchema), async (req, res, next) => {
    try {
        const result = await UserService.updatePrivateProfile(req.params.manageToken, req.body);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// PATCH /api/manage/:manageToken/status — Activate or deactivate QR code (authenticated)
router.patch('/manage/:manageToken/status', manageLimiter, customerAuth, validate(updateStatusSchema), async (req, res, next) => {
    try {
        const result = await UserService.updateStatus(req.params.manageToken, req.body.status);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/manage/:manageToken — Permanently delete QR profile (authenticated)
router.delete('/manage/:manageToken', manageLimiter, customerAuth, async (req, res, next) => {
    try {
        const result = await UserService.deletePrivateProfile(req.params.manageToken);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/manage/:manageToken/regenerate — Regenerate private management URL (authenticated)
router.post('/manage/:manageToken/regenerate', manageLimiter, customerAuth, async (req, res, next) => {
    try {
        const result = await UserService.regenerateManageToken(req.params.manageToken);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/manage/:manageToken/qr/:format — Download QR code (png, highres, svg)
router.get('/manage/:manageToken/qr/:format', manageLimiter, async (req, res, next) => {
    try {
        const profile = await UserService.getPrivateProfile(req.params.manageToken);
        const format = (req.params.format || 'png').toLowerCase();
        const filename = `tagify-${profile.vehicle_number || profile.name || 'qr'}-${profile.token}`;

        if (format === 'svg') {
            const svgString = await QRService.generateSvgString(profile.token);
            res.setHeader('Content-Type', 'image/svg+xml');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}.svg"`);
            return res.send(svgString);
        }

        const width = format === 'highres' ? 1200 : 500;
        const pngBuffer = await QRService.generatePngBuffer(profile.token, width);
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}-${width}px.png"`);
        return res.send(pngBuffer);
    } catch (err) {
        next(err);
    }
});

// ════════════════════════════════════════════════════════════════════════════
// 3. ADMINISTRATOR ENDPOINTS (ADMIN-ONLY AUTHENTICATION)
// ════════════════════════════════════════════════════════════════════════════

// POST /api/admin/login — Administrator authentication
router.post('/admin/login', adminLoginLimiter, validate(adminLoginSchema), async (req, res, next) => {
    try {
        const { username, password } = req.body;
        const result = await AdminService.login(username, password);

        res.cookie('admin_token', result.token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 12 * 60 * 60 * 1000 // 12 hours
        });

        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/admin/logout
router.post('/admin/logout', (req, res) => {
    res.clearCookie('admin_token');
    return ok(res, { message: 'Logged out successfully' });
});

// GET /api/admin/me
router.get('/admin/me', adminAuth, (req, res) => {
    return ok(res, { admin: req.admin });
});

// GET /api/admin/stats — Overview analytics
router.get('/admin/stats', adminAuth, async (req, res, next) => {
    try {
        const stats = await AdminService.getDashboardStats();
        return ok(res, stats);
    } catch (err) {
        next(err);
    }
});

// GET /api/admin/profiles — Paginated profile monitor
router.get('/admin/profiles', adminAuth, async (req, res, next) => {
    try {
        const { page, limit, status, search } = req.query;
        const data = await AdminService.getProfiles({ page, limit, status, search });
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// PATCH /api/admin/profiles/:id/status — Activate/deactivate/delete profile
router.patch('/admin/profiles/:id/status', adminAuth, async (req, res, next) => {
    try {
        const { status } = req.body;
        const result = await AdminService.setProfileStatus(req.params.id, status);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/admin/reports — List abuse reports
router.get('/admin/reports', adminAuth, async (req, res, next) => {
    try {
        const { status, page, limit } = req.query;
        const data = await AdminService.getReports({ status, page, limit });
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// PATCH /api/admin/reports/:id — Update report status
router.patch('/admin/reports/:id', adminAuth, async (req, res, next) => {
    try {
        const { status } = req.body;
        const result = await AdminService.updateReport(req.params.id, status);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/admin/logs — Platform error and audit logs
router.get('/admin/logs', adminAuth, async (req, res, next) => {
    try {
        const limit = req.query.limit || 50;
        const logs = await AdminService.getLogs(limit);
        return ok(res, logs);
    } catch (err) {
        next(err);
    }
});

// GET /api/admin/customers – Registered customer list
router.get('/admin/customers', adminAuth, async (req, res, next) => {
    try {
        const { search, page, limit } = req.query;
        const data = await AdminService.getCustomers({ search, page, limit });
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// ══════════════════════════════════════════════════════════════════════════════
// 4. CUSTOMER AUTHENTICATION ENDPOINTS (OPTIONAL – GUESTS ALWAYS ALLOWED)
// ══════════════════════════════════════════════════════════════════════════════

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many authentication attempts. Please try again later.' }
});

// POST /api/auth/register
router.post('/auth/register', authLimiter, validate(registerCustomerSchema), async (req, res, next) => {
    try {
        const result = await AuthService.register(req.body);
        res.cookie('customer_token', result.token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000
        });
        return created(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/login
router.post('/auth/login', authLimiter, validate(loginCustomerSchema), async (req, res, next) => {
    try {
        const result = await AuthService.login(req.body);
        res.cookie('customer_token', result.token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000
        });
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/logout
router.post('/auth/logout', (req, res) => {
    res.clearCookie('customer_token');
    return ok(res, { message: 'Logged out successfully' });
});

// GET /api/auth/me
router.get('/auth/me', customerAuth, async (req, res, next) => {
    try {
        const account = await AuthService.getMe(req.user.id);
        return ok(res, account);
    } catch (err) {
        next(err);
    }
});

// PUT /api/auth/account – Update name, email, password
router.put('/auth/account', customerAuth, validate(updateAccountSchema), async (req, res, next) => {
    try {
        const result = await AuthService.updateAccount(req.user.id, req.body);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/auth/account – Delete customer account
router.delete('/auth/account', customerAuth, validate(deleteAccountSchema), async (req, res, next) => {
    try {
        const result = await AuthService.deleteAccount(req.user.id, req.body);
        res.clearCookie('customer_token');
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/forgot-password
router.post('/auth/forgot-password', recoverLimiter, validate(forgotPasswordSchema), async (req, res, next) => {
    try {
        const result = await AuthService.forgotPassword(req.body.email);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/reset-password
router.post('/auth/reset-password', recoverLimiter, validate(resetPasswordSchema), async (req, res, next) => {
    try {
        const result = await AuthService.resetPassword(req.body.token, req.body.password);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// ══════════════════════════════════════════════════════════════════════════════
// 5. CUSTOMER DASHBOARD ENDPOINTS (AUTHENTICATED CUSTOMERS)
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/dashboard/overview
router.get('/dashboard/overview', customerAuth, async (req, res, next) => {
    try {
        const data = await CustomerService.getDashboardOverview(req.user.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// GET /api/dashboard/qrs
router.get('/dashboard/qrs', customerAuth, async (req, res, next) => {
    try {
        const data = await CustomerService.getMyQRs(req.user.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// GET /api/dashboard/qrs/:id
router.get('/dashboard/qrs/:id', customerAuth, async (req, res, next) => {
    try {
        const data = await CustomerService.getMyQR(req.user.id, req.params.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// PUT /api/dashboard/qrs/:id
router.put('/dashboard/qrs/:id', customerAuth, validate(updateProfileSchema), async (req, res, next) => {
    try {
        const result = await CustomerService.updateMyQR(req.user.id, req.params.id, req.body);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// PATCH /api/dashboard/qrs/:id/status
router.patch('/dashboard/qrs/:id/status', customerAuth, validate(updateStatusSchema), async (req, res, next) => {
    try {
        const result = await CustomerService.toggleMyQRStatus(req.user.id, req.params.id, req.body.status);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/dashboard/qrs/:id
router.delete('/dashboard/qrs/:id', customerAuth, async (req, res, next) => {
    try {
        const result = await CustomerService.deleteMyQR(req.user.id, req.params.id);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/dashboard/qrs/:id/qr/:format – Download QR (png, highres, svg)
router.get('/dashboard/qrs/:id/qr/:format', customerAuth, async (req, res, next) => {
    try {
        const qr = await CustomerService.getMyQR(req.user.id, req.params.id);
        const format = (req.params.format || 'png').toLowerCase();
        const filename = `tagify-${qr.vehicle_number || qr.name || 'qr'}-${qr.token}`;

        if (format === 'svg') {
            const svgString = await QRService.generateSvgString(qr.token);
            res.setHeader('Content-Type', 'image/svg+xml');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}.svg"`);
            return res.send(svgString);
        }
        const width = format === 'highres' ? 1200 : 500;
        const pngBuffer = await QRService.generatePngBuffer(qr.token, width);
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}-${width}px.png"`);
        return res.send(pngBuffer);
    } catch (err) {
        next(err);
    }
});

// POST /api/dashboard/claim – Claim a guest QR to this account
router.post('/dashboard/claim', customerAuth, validate(claimQRSchema), async (req, res, next) => {
    try {
        const result = await CustomerService.claimQR(req.user.id, req.body.credential);
        return ok(res, result);
    } catch (err) {
        next(err);
    }
});

// GET /api/demo/qr – Branded Tagify demo QR SVG (for landing hero & live preview)
router.get('/demo/qr', async (req, res, next) => {
    try {
        const target = `${resolveBaseUrl().replace(/\/$/, '')}/generate`;
        const svg = await QRService.generateCustomSvg(target);
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.send(svg);
    } catch (err) {
        next(err);
    }
});

// GET /api/u/:token/qr/:format – Branded QR image for printable sticker view
router.get('/u/:token/qr/:format', scanLimiter, async (req, res, next) => {
    try {
        const user = await UserRepository.findByToken(req.params.token);
        if (!user || user.status === 'deleted') {
            return notFound(res, 'QR tag not found');
        }
        const format = (req.params.format || 'png').toLowerCase();
        if (format === 'svg') {
            const svg = await QRService.generateSvgString(user.token);
            res.setHeader('Content-Type', 'image/svg+xml');
            return res.send(svg);
        }
        const png = await QRService.generatePngBuffer(user.token, 600);
        res.setHeader('Content-Type', 'image/png');
        return res.send(png);
    } catch (err) {
        next(err);
    }
});

const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many messages sent. Please wait a few minutes before trying again.' }
});

async function handleContactSubmission(req, res, next) {
    try {
        const { name, email, subject, category, message, website } = req.body;
        if (website && website.trim().length > 0) {
            return fail(res, 'Unable to process submission.', 400);
        }
        await NotificationService.sendContactEmail({ name, email, subject, category, message });
        return ok(res, { message: 'Thank you for contacting Tagify! Your message has been sent successfully.' });
    } catch (err) {
        next(err);
    }
}

// POST /api/contact – Public Contact Us email delivery
router.post('/contact', contactLimiter, validate(contactSchema), handleContactSubmission);

// POST /api/support – Alias for contact submission
router.post('/support', contactLimiter, validate(supportSchema), handleContactSubmission);

// GET /api/dashboard/analytics
router.get('/dashboard/analytics', customerAuth, async (req, res, next) => {
    try {
        const data = await CustomerService.getCustomerAnalytics(req.user.id, req.query.days);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.use('/', orderRoutes);

module.exports = router;
