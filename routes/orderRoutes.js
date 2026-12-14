const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const adminAuth = require('../middleware/adminAuth');
const { customerAuth, optionalCustomerAuth } = require('../middleware/customerAuth');
const OrderService = require('../services/OrderService');
const { ok, created } = require('../utils/response');
const {
    orderPreviewSchema,
    orderCheckoutSchema,
    verifyPaymentSchema,
    paymentFailedSchema,
    trackOrderSchema,
    adminUpdateOrderStatusSchema,
    adminUpdateProductSchema,
    adminUpdatePackageSchema,
} = require('../validators/schemas');

const orderLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many order requests. Please wait a moment.' }
});

const trackLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many tracking attempts. Please try again shortly.' }
});

// ── Public & Customer Order Endpoints ────────────────────────────────────────

router.get('/orders/catalog', async (req, res, next) => {
    try {
        const data = await OrderService.getPublicCatalog();
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/preview', validate(orderPreviewSchema), async (req, res, next) => {
    try {
        const data = await OrderService.previewOrder(req.body.packageId);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/checkout', orderLimiter, optionalCustomerAuth, validate(orderCheckoutSchema), async (req, res, next) => {
    try {
        const accountId = req.user ? req.user.id : null;
        const data = await OrderService.createCheckoutOrder(req.body, accountId);
        return created(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/verify-payment', orderLimiter, validate(verifyPaymentSchema), async (req, res, next) => {
    try {
        const data = await OrderService.verifyCheckoutPayment(req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/payment-failed', orderLimiter, validate(paymentFailedSchema), async (req, res, next) => {
    try {
        const data = await OrderService.recordPaymentFailure(req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/webhook/razorpay', async (req, res, next) => {
    try {
        const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
        const signature = req.headers['x-razorpay-signature'];
        const data = await OrderService.handleRazorpayWebhook(rawBody, signature);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/orders/track', trackLimiter, validate(trackOrderSchema), async (req, res, next) => {
    try {
        const data = await OrderService.trackOrder(req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.get('/orders/my', customerAuth, async (req, res, next) => {
    try {
        const data = await OrderService.getMyOrders(req.user.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

// ── Admin Order & Pricing Endpoints ──────────────────────────────────────────

router.get('/admin/orders', adminAuth, async (req, res, next) => {
    try {
        const data = await OrderService.listAdminOrders(req.query);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.get('/admin/orders/:id', adminAuth, async (req, res, next) => {
    try {
        const data = await OrderService.getAdminOrder(req.params.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.patch('/admin/orders/:id/status', adminAuth, validate(adminUpdateOrderStatusSchema), async (req, res, next) => {
    try {
        const data = await OrderService.updateAdminOrderStatus(req.params.id, req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.post('/admin/orders/:id/retry-email', adminAuth, async (req, res, next) => {
    try {
        const data = await OrderService.retryOrderConfirmationEmail(req.params.id);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.get('/admin/catalog', adminAuth, async (req, res, next) => {
    try {
        const data = await OrderService.getAdminCatalog();
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.put('/admin/product', adminAuth, validate(adminUpdateProductSchema), async (req, res, next) => {
    try {
        const data = await OrderService.updateAdminProduct(req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

router.put('/admin/packages/:id', adminAuth, validate(adminUpdatePackageSchema), async (req, res, next) => {
    try {
        const data = await OrderService.updateAdminPackage(req.params.id, req.body);
        return ok(res, data);
    } catch (err) {
        next(err);
    }
});

module.exports = router;
