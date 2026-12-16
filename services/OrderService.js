const crypto = require('crypto');
const Razorpay = require('razorpay');
const db = require('../db/db');
const OrderRepository = require('../repositories/OrderRepository');
const UserRepository = require('../repositories/UserRepository');
const NotificationService = require('./NotificationService');
const LogRepository = require('../repositories/LogRepository');

const ALLOWED_TRANSITIONS = {
    PENDING_PAYMENT: ['PAID', 'PAYMENT_FAILED', 'CANCELLED'],
    PAID: ['CONFIRMED', 'PROCESSING', 'CANCELLED', 'REFUNDED'],
    CONFIRMED: ['SHIPPING', 'SHIPPED', 'CANCELLED', 'REFUNDED'],
    PROCESSING: ['SHIPPING', 'SHIPPED', 'CANCELLED', 'REFUNDED'],
    SHIPPING: ['SHIPPED', 'CANCELLED', 'REFUNDED'],
    SHIPPED: ['OUT_FOR_DELIVERY', 'DELIVERED'],
    OUT_FOR_DELIVERY: ['DELIVERED'],
    DELIVERED: ['REFUNDED'],
    PAYMENT_FAILED: ['PENDING_PAYMENT', 'CANCELLED'],
    CANCELLED: [],
    REFUNDED: []
};

let customRazorpayFactory = null;

function setRazorpayFactoryForTest(factory) {
    customRazorpayFactory = factory;
}

function getRazorpayClient() {
    if (customRazorpayFactory) {
        return customRazorpayFactory();
    }
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret) {
        throw Object.assign(
            new Error('Online payment gateway is not configured yet. Please configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'),
            { status: 503, code: 'RAZORPAY_NOT_CONFIGURED' }
        );
    }
    return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

function getPublicKeyId() {
    return (process.env.RAZORPAY_KEY_ID || '').trim() || null;
}

function hashToken(raw) {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function normalizeMobile(mobile) {
    const digits = String(mobile || '').replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
}

function computePricing(pkg) {
    const subtotalPaise = Number(pkg.price_paise);
    const deliveryPaise = Number(pkg.delivery_charge_paise || 0);
    const taxRate = Number(pkg.tax_rate_percent || 0);
    const taxPaise = Math.round(((subtotalPaise + deliveryPaise) * taxRate) / 100);
    const totalPaise = subtotalPaise + deliveryPaise + taxPaise;
    return { subtotalPaise, deliveryPaise, taxPaise, totalPaise };
}

function generateOrderNumber() {
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tsPart = String(Date.now()).slice(-4);
    return `TAG-ORD-${tsPart}${rand}`;
}

async function getPublicCatalog() {
    const catalog = await OrderRepository.getActiveCatalog();
    if (!catalog || !catalog.product.is_active || !catalog.packages || catalog.packages.length === 0) {
        return {
            available: false,
            product: null,
            packages: [],
            razorpayKeyId: getPublicKeyId()
        };
    }
    return {
        available: true,
        product: {
            id: catalog.product.id,
            name: catalog.product.name,
            description: catalog.product.description,
            image_url: catalog.product.image_url,
            delivery_charge_paise: catalog.product.delivery_charge_paise,
            tax_rate_percent: Number(catalog.product.tax_rate_percent)
        },
        packages: catalog.packages.map((p) => ({
            id: p.id,
            name: p.name,
            quantity: p.quantity,
            price_paise: p.price_paise,
            badge_text: p.badge_text
        })),
        razorpayKeyId: getPublicKeyId()
    };
}

async function previewOrder(packageId) {
    const pkg = await OrderRepository.getPackageWithProduct(packageId);
    if (!pkg || !pkg.product_active || !pkg.package_active) {
        throw Object.assign(new Error('Selected package is not available'), { status: 404 });
    }
    const pricing = computePricing(pkg);
    return {
        productName: pkg.product_name,
        packageId: pkg.package_id,
        packageName: pkg.package_name,
        quantity: pkg.quantity,
        ...pricing,
        currency: 'INR'
    };
}

/**
 * Step 4 & 5 of Checkout:
 * Validates delivery details, computes authoritative pricing from DB,
 * creates MySQL order (PENDING_PAYMENT) + Razorpay order.
 */
function extractQrToken(rawInput) {
    if (!rawInput || typeof rawInput !== 'string') return null;
    let s = rawInput.trim();
    if (!s) return null;
    if (s.includes('/u/')) {
        s = s.split('/u/').pop().split('?')[0].split('#')[0].trim();
    }
    return s;
}

async function createCheckoutOrder(data, accountId = null) {
    const pkg = await OrderRepository.getPackageWithProduct(data.packageId);
    if (!pkg || !pkg.product_active || !pkg.package_active) {
        throw Object.assign(new Error('Selected sticker package is not available'), { status: 404 });
    }

    let selectedQrToken = null;
    let selectedQrLabel = 'Standard Tagify QR Stickers';
    const rawQrToken = extractQrToken(data.qrToken);
    if (rawQrToken) {
        const qr = await UserRepository.findByToken(rawQrToken);
        if (!qr || qr.status === 'deleted') {
            throw Object.assign(new Error('The selected QR code was not found. Please select a valid QR or enter a valid Tagify QR URL.'), { status: 400 });
        }
        selectedQrToken = qr.token;
        selectedQrLabel = [qr.vehicle_number, qr.label, qr.name].filter(Boolean).join(' \u2014 ') || qr.token;
    }

    const rzpClient = getRazorpayClient();
    const pricing = computePricing(pkg);
    const orderNumber = generateOrderNumber();
    const trackingSecret = crypto.randomBytes(24).toString('hex');
    const trackingHash = hashToken(trackingSecret);
    const normalizedMobile = normalizeMobile(data.mobile);
    const cleanEmail = data.email.trim().toLowerCase();

    // Create Razorpay Order first using trusted backend-computed amount
    let rzpOrder;
    try {
        rzpOrder = await rzpClient.orders.create({
            amount: pricing.totalPaise,
            currency: 'INR',
            receipt: orderNumber,
            notes: {
                tagify_order_number: orderNumber,
                package_id: String(pkg.package_id),
                quantity: String(pkg.quantity)
            }
        });
    } catch (rzpErr) {
        console.error('[OrderService] Razorpay order creation failed:', rzpErr.message);
        throw Object.assign(new Error('Unable to initiate Razorpay payment. Please try again.'), { status: 502 });
    }

    const conn = await db.pool.getConnection();
    let orderId;
    try {
        await conn.beginTransaction();

        const [orderRes] = await conn.query(
            `INSERT INTO orders (
                order_number, account_id, customer_name, customer_mobile, customer_email,
                tracking_token_hash, status, payment_status,
                subtotal_paise, delivery_paise, tax_paise, total_paise, currency
             ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', 'PENDING', ?, ?, ?, ?, 'INR')`,
            [
                orderNumber,
                accountId || null,
                data.fullName,
                normalizedMobile,
                cleanEmail,
                trackingHash,
                pricing.subtotalPaise,
                pricing.deliveryPaise,
                pricing.taxPaise,
                pricing.totalPaise
            ]
        );
        orderId = orderRes.insertId;

        await conn.query(
            `INSERT INTO order_items (
                order_id, product_id, package_id, product_name_snapshot, package_name_snapshot,
                quantity, unit_package_price_paise, line_total_paise, qr_token, qr_label_snapshot
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                orderId,
                pkg.product_id,
                pkg.package_id,
                pkg.product_name,
                pkg.package_name,
                pkg.quantity,
                pkg.price_paise,
                pricing.subtotalPaise,
                selectedQrToken,
                selectedQrLabel
            ]
        );

        await conn.query(
            `INSERT INTO shipping_addresses (
                order_id, full_name, mobile, email, house_building, street_area, landmark, city, state, pin_code
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                orderId,
                data.fullName,
                normalizedMobile,
                cleanEmail,
                data.houseBuilding,
                data.streetArea,
                data.landmark || null,
                data.city,
                data.state,
                data.pinCode
            ]
        );

        await conn.query(
            `INSERT INTO payments (
                order_id, gateway, razorpay_order_id, amount_paise, currency, status
             ) VALUES (?, 'razorpay', ?, ?, 'INR', 'CREATED')`,
            [orderId, rzpOrder.id, pricing.totalPaise]
        );

        await conn.commit();
    } catch (err) {
        try { await conn.rollback(); } catch (_) {}
        throw err;
    } finally {
        conn.release();
    }

    await LogRepository.log({
        level: 'info',
        message: `Order created (${orderNumber}) - Razorpay ${rzpOrder.id}`,
        context: { orderId, totalPaise: pricing.totalPaise, accountId }
    });

    return {
        orderId,
        orderNumber,
        trackingSecret,
        razorpayOrderId: rzpOrder.id,
        amountPaise: pricing.totalPaise,
        currency: 'INR',
        keyId: getPublicKeyId(),
        prefill: {
            name: data.fullName,
            email: cleanEmail,
            contact: normalizedMobile
        },
        summary: {
            productName: pkg.product_name,
            packageName: pkg.package_name,
            quantity: pkg.quantity,
            qrToken: selectedQrToken,
            qrLabel: selectedQrLabel,
            ...pricing
        }
    };
}

/**
 * Mark an order as PAID inside a DB transaction (shared by verify-payment and webhook).
 * Idempotent: safely ignores duplicate payment confirmations.
 */
async function markOrderPaidAtomic({ razorpayOrderId, razorpayPaymentId, razorpaySignature = null, method = null, rawEventId = null }) {
    const conn = await db.pool.getConnection();
    let fullOrder = null;
    let newlyPaid = false;

    try {
        await conn.beginTransaction();

        const [payRows] = await conn.query(
            `SELECT * FROM payments WHERE razorpay_order_id = ? FOR UPDATE`,
            [razorpayOrderId]
        );
        const payment = payRows[0];
        if (!payment) {
            await conn.rollback();
            throw Object.assign(new Error('Payment order reference not found'), { status: 404 });
        }

        const [ordRows] = await conn.query(
            `SELECT * FROM orders WHERE id = ? FOR UPDATE`,
            [payment.order_id]
        );
        const order = ordRows[0];
        if (!order) {
            await conn.rollback();
            throw Object.assign(new Error('Order not found'), { status: 404 });
        }

        // Duplicate payment / already paid idempotency guard
        if (order.payment_status === 'PAID' || payment.status === 'CAPTURED') {
            await conn.commit();
            fullOrder = await OrderRepository.getFullOrderDetailsById(order.id);
            return { alreadyProcessed: true, order: fullOrder };
        }

        await conn.query(
            `UPDATE payments
             SET razorpay_payment_id = ?,
                 razorpay_signature = COALESCE(?, razorpay_signature),
                 status = 'CAPTURED',
                 method = COALESCE(?, method),
                 raw_event_id = COALESCE(?, raw_event_id)
             WHERE id = ?`,
            [razorpayPaymentId, razorpaySignature, method, rawEventId, payment.id]
        );

        await conn.query(
            `UPDATE orders
             SET status = 'PAID',
                 payment_status = 'PAID',
                 paid_at = COALESCE(paid_at, NOW())
             WHERE id = ?`,
            [order.id]
        );

        await conn.query(
            `INSERT IGNORE INTO shipments (order_id) VALUES (?)`,
            [order.id]
        );

        await conn.query(
            `INSERT INTO order_status_history (order_id, status, note) VALUES (?, 'PAID', 'Payment verified and order placed')`,
            [order.id]
        );

        await conn.commit();
        newlyPaid = true;
        fullOrder = await OrderRepository.getFullOrderDetailsById(order.id);
    } catch (err) {
        try { await conn.rollback(); } catch (_) {}
        throw err;
    } finally {
        conn.release();
    }

    // Dispatch confirmation & admin notification emails asynchronously without failing the paid order
    if (newlyPaid && fullOrder) {
        setImmediate(() => {
            NotificationService.sendAdminNewOrderNotification(fullOrder, { paymentMethod: method })
                .catch((err) => console.error('[Order] Async admin order notification error:', err.message));
        });

        const mailRes = await NotificationService.sendOrderConfirmationEmail(fullOrder);
        if (mailRes.sent) {
            await db.pool.query(
                `UPDATE orders SET email_notification_status = 'sent', email_last_error = NULL WHERE id = ?`,
                [fullOrder.id]
            );
        } else {
            await db.pool.query(
                `UPDATE orders SET email_notification_status = 'failed', email_last_error = ? WHERE id = ?`,
                [mailRes.error || 'Email delivery failed', fullOrder.id]
            );
        }
    }

    return { alreadyProcessed: false, order: fullOrder };
}

/**
 * Verify Razorpay Checkout signature on the backend using HMAC-SHA256.
 */
async function verifyCheckoutPayment({ orderNumber, razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keySecret) {
        throw Object.assign(new Error('Payment verification secret is not configured'), { status: 503 });
    }

    const order = await OrderRepository.findByOrderNumber(orderNumber);
    if (!order) {
        throw Object.assign(new Error('Order not found'), { status: 404 });
    }

    const expectedSig = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

    const expectedBuf = Buffer.from(expectedSig, 'hex');
    const actualBuf = Buffer.from(String(razorpay_signature || ''), 'hex');
    const validSig = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!validSig) {
        await db.pool.query(
            `UPDATE payments SET status = 'FAILED', failure_reason = 'Invalid payment signature' WHERE razorpay_order_id = ? AND status = 'CREATED'`,
            [razorpay_order_id]
        );
        throw Object.assign(new Error('Payment signature verification failed'), { status: 400 });
    }

    const res = await markOrderPaidAtomic({
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature
    });

    return formatPublicConfirmation(res.order);
}

async function recordPaymentFailure({ orderNumber, razorpay_order_id, status = 'PAYMENT_FAILED', reason = 'Payment not completed' }) {
    const order = await OrderRepository.findByOrderNumber(orderNumber);
    if (!order || order.payment_status === 'PAID') return { updated: false };

    const payStatus = status === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
    const orderStatus = status === 'CANCELLED' ? 'CANCELLED' : 'PAYMENT_FAILED';

    await db.pool.query(
        `UPDATE orders SET status = ?, payment_status = ? WHERE id = ? AND payment_status != 'PAID'`,
        [orderStatus, payStatus, order.id]
    );
    if (razorpay_order_id) {
        await db.pool.query(
            `UPDATE payments SET status = ?, failure_reason = ? WHERE razorpay_order_id = ? AND status = 'CREATED'`,
            [payStatus, reason, razorpay_order_id]
        );
    }
    return { updated: true, status: orderStatus };
}

/**
 * Razorpay Webhook Handler: independently verifies x-razorpay-signature against raw body.
 */
async function handleRazorpayWebhook(rawBody, signatureHeader) {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!webhookSecret) {
        throw Object.assign(new Error('Webhook secret not configured'), { status: 503 });
    }

    const expectedSig = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');

    const expectedBuf = Buffer.from(expectedSig, 'hex');
    const actualBuf = Buffer.from(String(signatureHeader || ''), 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        throw Object.assign(new Error('Invalid webhook signature'), { status: 400 });
    }

    const event = JSON.parse(rawBody.toString('utf8'));
    const eventType = event.event;
    const payEntity = event.payload && event.payload.payment && event.payload.payment.entity;
    const orderEntity = event.payload && event.payload.order && event.payload.order.entity;

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
        const rzpOrderId = (payEntity && payEntity.order_id) || (orderEntity && orderEntity.id);
        const rzpPaymentId = (payEntity && payEntity.id) || `webhook_${rzpOrderId}`;
        const method = payEntity ? payEntity.method : null;

        if (rzpOrderId) {
            const result = await markOrderPaidAtomic({
                razorpayOrderId: rzpOrderId,
                razorpayPaymentId: rzpPaymentId,
                method,
                rawEventId: event.account_id ? `${eventType}:${rzpPaymentId}` : eventType
            });
            return { handled: true, alreadyProcessed: result.alreadyProcessed };
        }
    } else if (eventType === 'payment.failed' && payEntity && payEntity.order_id) {
        const [payRows] = await db.pool.query(`SELECT order_id, status FROM payments WHERE razorpay_order_id = ?`, [payEntity.order_id]);
        if (payRows[0] && payRows[0].status === 'CREATED') {
            await db.pool.query(
                `UPDATE payments SET status = 'FAILED', failure_reason = ? WHERE razorpay_order_id = ? AND status = 'CREATED'`,
                [payEntity.error_description || 'Payment failed', payEntity.order_id]
            );
            await db.pool.query(
                `UPDATE orders SET status = 'PAYMENT_FAILED', payment_status = 'FAILED' WHERE id = ? AND payment_status != 'PAID'`,
                [payRows[0].order_id]
            );
        }
        return { handled: true };
    }

    return { handled: true, ignored: eventType };
}

function formatPublicConfirmation(order) {
    if (!order) return null;
    const item = order.items && order.items[0];
    return {
        orderNumber: order.order_number,
        productName: item ? item.product_name_snapshot : 'Tagify QR Safety Stickers',
        packageName: item ? item.package_name_snapshot : '',
        quantity: item ? item.quantity : 0,
        qrToken: item ? item.qr_token : null,
        qrLabel: item && item.qr_label_snapshot ? item.qr_label_snapshot : 'Standard Tagify QR Stickers',
        subtotalPaise: order.subtotal_paise,
        deliveryPaise: order.delivery_paise,
        taxPaise: order.tax_paise,
        totalPaise: order.total_paise,
        customerName: order.customer_name,
        paymentStatus: order.payment_status,
        orderStatus: order.status,
        orderDate: order.paid_at || order.created_at,
        address: order.address ? {
            fullName: order.address.full_name,
            houseBuilding: order.address.house_building,
            streetArea: order.address.street_area,
            landmark: order.address.landmark,
            city: order.address.city,
            state: order.address.state,
            pinCode: order.address.pin_code
        } : null,
        shipment: order.shipment ? {
            courierName: order.shipment.courier_name,
            trackingNumber: order.shipment.tracking_number,
            shippedAt: order.shipment.shipped_at,
            outForDeliveryAt: order.shipment.out_for_delivery_at,
            deliveredAt: order.shipment.delivered_at
        } : null,
        statusHistory: (order.statusHistory || []).map((h) => ({
            status: h.status,
            createdAt: h.created_at
        }))
    };
}

/**
 * Secure guest/customer order tracking.
 * Requires orderNumber AND matching email/mobile OR valid trackingSecret.
 */
async function trackOrder({ orderNumber, contact, trackingSecret }) {
    const order = await OrderRepository.findByOrderNumber(orderNumber.trim());
    if (!order) {
        throw Object.assign(new Error('Order not found. Please verify your Order ID and contact details.'), { status: 404 });
    }

    let authorized = false;
    if (trackingSecret) {
        const expectedBuf = Buffer.from(order.tracking_token_hash, 'hex');
        const actualBuf = Buffer.from(hashToken(trackingSecret.trim()), 'hex');
        if (expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf)) {
            authorized = true;
        }
    }

    if (!authorized && contact) {
        const clean = contact.trim().toLowerCase();
        const normPhone = normalizeMobile(contact);
        if (clean === order.customer_email.toLowerCase() || (normPhone.length === 10 && normPhone === order.customer_mobile)) {
            authorized = true;
        }
    }

    if (!authorized) {
        throw Object.assign(new Error('Order not found. Please verify your Order ID and email or mobile number.'), { status: 404 });
    }

    const full = await OrderRepository.getFullOrderDetailsById(order.id);
    return formatPublicConfirmation(full);
}

async function getMyOrders(accountId) {
    const rows = await OrderRepository.findByAccountId(accountId);
    return rows.map((r) => ({
        orderNumber: r.order_number,
        productName: r.product_name_snapshot || 'Tagify QR Safety Stickers',
        packageName: r.package_name_snapshot || '',
        quantity: r.quantity || 0,
        qrToken: r.qr_token || null,
        qrLabel: r.qr_label_snapshot || 'Standard Tagify QR Stickers',
        totalPaise: r.total_paise,
        paymentStatus: r.payment_status,
        orderStatus: r.status,
        orderDate: r.paid_at || r.created_at,
        courierName: r.courier_name,
        trackingNumber: r.tracking_number,
        addressSummary: [r.house_building, r.street_area, r.city, r.state, r.pin_code].filter(Boolean).join(', ')
    }));
}

// ── Admin Order & Catalog Management ─────────────────────────────────────────

async function listAdminOrders(query) {
    const page = Math.max(1, parseInt(query.page || '1', 10));
    const limit = Math.min(50, Math.max(1, parseInt(query.limit || '20', 10)));
    const offset = (page - 1) * limit;

    const [orders, total] = await Promise.all([
        OrderRepository.findAllAdmin({
            search: query.search,
            status: query.status,
            paymentStatus: query.paymentStatus,
            limit,
            offset
        }),
        OrderRepository.countAllAdmin({
            search: query.search,
            status: query.status,
            paymentStatus: query.paymentStatus
        })
    ]);

    return { orders, total, page, limit };
}

async function getAdminOrder(orderId) {
    const order = await OrderRepository.getFullOrderDetailsById(orderId);
    if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
    return order;
}

async function updateAdminOrderStatus(orderId, { status, courierName, trackingNumber, notes }) {
    const order = await OrderRepository.findById(orderId);
    if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });

    if (order.status !== status) {
        const allowed = ALLOWED_TRANSITIONS[order.status] || [];
        if (!allowed.includes(status)) {
            throw Object.assign(
                new Error(`Invalid order status transition from ${order.status} to ${status}`),
                { status: 400 }
            );
        }
    }

    const nextPaymentStatus =
        status === 'REFUNDED' ? 'REFUNDED'
        : status === 'CANCELLED' && order.payment_status === 'PENDING' ? 'CANCELLED'
        : order.payment_status;

    const conn = await db.pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(
            `UPDATE orders SET status = ?, payment_status = ? WHERE id = ?`,
            [status, nextPaymentStatus, order.id]
        );

        await conn.query(`INSERT IGNORE INTO shipments (order_id) VALUES (?)`, [order.id]);
        await conn.query(
            `UPDATE shipments
             SET courier_name = COALESCE(NULLIF(?, ''), courier_name),
                 tracking_number = COALESCE(NULLIF(?, ''), tracking_number),
                 notes = COALESCE(NULLIF(?, ''), notes),
                 shipped_at = CASE WHEN ? = 'SHIPPED' AND shipped_at IS NULL THEN NOW() ELSE shipped_at END,
                 out_for_delivery_at = CASE WHEN ? = 'OUT_FOR_DELIVERY' AND out_for_delivery_at IS NULL THEN NOW() ELSE out_for_delivery_at END,
                 delivered_at = CASE WHEN ? = 'DELIVERED' AND delivered_at IS NULL THEN NOW() ELSE delivered_at END
             WHERE order_id = ?`,
            [courierName || '', trackingNumber || '', notes || '', status, status, status, order.id]
        );

        if (order.status !== status) {
            await conn.query(
                `INSERT INTO order_status_history (order_id, status, note) VALUES (?, ?, ?)`,
                [order.id, status, notes || null]
            );
        }

        if (status === 'REFUNDED') {
            await conn.query(`UPDATE payments SET status = 'REFUNDED' WHERE order_id = ? AND status = 'CAPTURED'`, [order.id]);
        }

        await conn.commit();
    } catch (err) {
        try { await conn.rollback(); } catch (_) {}
        throw err;
    } finally {
        conn.release();
    }

    const updated = await OrderRepository.getFullOrderDetailsById(order.id);
    if (order.status !== status && (status === 'SHIPPED' || status === 'DELIVERED')) {
        setImmediate(() => {
            NotificationService.sendOrderStatusEmail(updated, status)
                .catch((err) => console.error('[Order] Async order status email error:', err.message));
        });
    }
    return updated;
}

async function retryOrderConfirmationEmail(orderId) {
    const order = await OrderRepository.getFullOrderDetailsById(orderId);
    if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
    if (order.payment_status !== 'PAID') {
        throw Object.assign(new Error('Confirmation email can only be sent for paid orders'), { status: 400 });
    }
    const mailRes = await NotificationService.sendOrderConfirmationEmail(order, { allowRetry: true });
    if (mailRes.sent) {
        await db.pool.query(`UPDATE orders SET email_notification_status = 'sent', email_last_error = NULL WHERE id = ?`, [order.id]);
        return { message: 'Order confirmation email sent' };
    }
    await db.pool.query(`UPDATE orders SET email_notification_status = 'failed', email_last_error = ? WHERE id = ?`, [mailRes.error || 'Failed', order.id]);
    throw Object.assign(new Error(mailRes.error || 'Email delivery failed'), { status: 502 });
}

async function getAdminCatalog() {
    const catalog = await OrderRepository.getAdminCatalog();
    if (!catalog) throw Object.assign(new Error('Catalog not found'), { status: 404 });
    return catalog;
}

async function updateAdminProduct(data) {
    const catalog = await OrderRepository.getAdminCatalog();
    if (!catalog) throw Object.assign(new Error('Product not found'), { status: 404 });
    await OrderRepository.updateProduct(catalog.product.id, data);
    return OrderRepository.getAdminCatalog();
}

async function updateAdminPackage(packageId, data) {
    const affected = await OrderRepository.updatePackage(packageId, data);
    if (!affected) throw Object.assign(new Error('Package not found'), { status: 404 });
    return OrderRepository.getAdminCatalog();
}

module.exports = {
    setRazorpayFactoryForTest,
    getPublicCatalog,
    previewOrder,
    createCheckoutOrder,
    verifyCheckoutPayment,
    recordPaymentFailure,
    handleRazorpayWebhook,
    trackOrder,
    getMyOrders,
    listAdminOrders,
    getAdminOrder,
    updateAdminOrderStatus,
    retryOrderConfirmationEmail,
    getAdminCatalog,
    updateAdminProduct,
    updateAdminPackage
};
