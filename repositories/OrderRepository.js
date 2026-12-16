const db = require('../db/db');

/**
 * Data access layer for E-Commerce Catalog, Orders, Payments, Addresses, and Shipments.
 */

async function getActiveCatalog() {
    const [products] = await db.pool.query(
        `SELECT id, slug, name, description, image_url, delivery_charge_paise, tax_rate_percent, is_active
         FROM products WHERE slug = 'tagify-qr-safety-stickers' LIMIT 1`
    );
    const product = products[0] || null;
    if (!product) return null;

    const [packages] = await db.pool.query(
        `SELECT id, product_id, name, quantity, price_paise, badge_text, sort_order, is_active
         FROM product_packages
         WHERE product_id = ? AND is_active = 1
         ORDER BY sort_order ASC, quantity ASC`,
        [product.id]
    );
    return { product, packages };
}

async function getAdminCatalog() {
    const [products] = await db.pool.query(
        `SELECT id, slug, name, description, image_url, delivery_charge_paise, tax_rate_percent, is_active, updated_at
         FROM products WHERE slug = 'tagify-qr-safety-stickers' LIMIT 1`
    );
    const product = products[0] || null;
    if (!product) return null;

    const [packages] = await db.pool.query(
        `SELECT id, product_id, name, quantity, price_paise, badge_text, sort_order, is_active, updated_at
         FROM product_packages
         WHERE product_id = ?
         ORDER BY sort_order ASC, quantity ASC`,
        [product.id]
    );
    return { product, packages };
}

async function getPackageWithProduct(packageId, conn = null) {
    const executor = conn || db.pool;
    const [rows] = await executor.query(
        `SELECT pkg.id AS package_id, pkg.name AS package_name, pkg.quantity, pkg.price_paise, pkg.is_active AS package_active,
                p.id AS product_id, p.name AS product_name, p.delivery_charge_paise, p.tax_rate_percent, p.is_active AS product_active
         FROM product_packages pkg
         JOIN products p ON p.id = pkg.product_id
         WHERE pkg.id = ? LIMIT 1`,
        [packageId]
    );
    return rows[0] || null;
}

async function updateProduct(productId, { description, image_url, delivery_charge_paise, tax_rate_percent }) {
    const [res] = await db.pool.query(
        `UPDATE products
         SET description = ?, image_url = ?, delivery_charge_paise = ?, tax_rate_percent = ?
         WHERE id = ?`,
        [description, image_url, delivery_charge_paise, tax_rate_percent, productId]
    );
    return res.affectedRows;
}

async function updatePackage(packageId, { name, price_paise, is_active, badge_text }) {
    const [res] = await db.pool.query(
        `UPDATE product_packages
         SET name = ?, price_paise = ?, is_active = ?, badge_text = ?
         WHERE id = ?`,
        [name, price_paise, is_active ? 1 : 0, badge_text || null, packageId]
    );
    return res.affectedRows;
}

async function findByOrderNumber(orderNumber, conn = null) {
    const executor = conn || db.pool;
    const [rows] = await executor.query(`SELECT * FROM orders WHERE order_number = ? LIMIT 1`, [orderNumber]);
    return rows[0] || null;
}

async function findById(orderId, conn = null) {
    const executor = conn || db.pool;
    const [rows] = await executor.query(`SELECT * FROM orders WHERE id = ? LIMIT 1`, [orderId]);
    return rows[0] || null;
}

async function getFullOrderDetailsById(orderId, conn = null) {
    const executor = conn || db.pool;
    const [orders] = await executor.query(`SELECT * FROM orders WHERE id = ? LIMIT 1`, [orderId]);
    const order = orders[0];
    if (!order) return null;

    const [items] = await executor.query(`SELECT * FROM order_items WHERE order_id = ?`, [order.id]);
    const [addresses] = await executor.query(`SELECT * FROM shipping_addresses WHERE order_id = ? LIMIT 1`, [order.id]);
    const [payments] = await executor.query(`SELECT id, razorpay_order_id, razorpay_payment_id, amount_paise, currency, status, method, failure_reason, created_at FROM payments WHERE order_id = ? ORDER BY created_at DESC`, [order.id]);
    const [shipments] = await executor.query(`SELECT * FROM shipments WHERE order_id = ? LIMIT 1`, [order.id]);
    const [statusHistory] = await executor.query(
        `SELECT status, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC`,
        [order.id]
    );

    return {
        ...order,
        items,
        address: addresses[0] || null,
        payments,
        shipment: shipments[0] || null,
        statusHistory
    };
}

async function findByAccountId(accountId) {
    const [rows] = await db.pool.query(
        `SELECT o.id, o.order_number, o.status, o.payment_status, o.subtotal_paise, o.delivery_paise, o.tax_paise, o.total_paise, o.paid_at, o.created_at,
                oi.product_name_snapshot, oi.package_name_snapshot, oi.quantity, oi.qr_token, oi.qr_label_snapshot,
                s.courier_name, s.tracking_number,
                sa.house_building, sa.street_area, sa.landmark, sa.city, sa.state, sa.pin_code
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN shipments s ON s.order_id = o.id
         LEFT JOIN shipping_addresses sa ON sa.order_id = o.id
         WHERE o.account_id = ?
         ORDER BY o.created_at DESC`,
        [accountId]
    );
    return rows;
}

async function findAllAdmin({ search, status, paymentStatus, limit = 20, offset = 0 }) {
    let sql = `
        SELECT o.*, oi.product_name_snapshot, oi.package_name_snapshot, oi.quantity, oi.qr_token, oi.qr_label_snapshot,
               sa.house_building, sa.street_area, sa.landmark, sa.city, sa.state, sa.pin_code,
               s.courier_name, s.tracking_number
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN shipping_addresses sa ON sa.order_id = o.id
        LEFT JOIN shipments s ON s.order_id = o.id
        WHERE 1=1`;
    const params = [];

    if (status) {
        sql += ` AND o.status = ?`;
        params.push(status);
    }
    if (paymentStatus) {
        sql += ` AND o.payment_status = ?`;
        params.push(paymentStatus);
    }
    if (search) {
        sql += ` AND (o.order_number LIKE ? OR o.customer_name LIKE ? OR o.customer_mobile LIKE ? OR o.customer_email LIKE ?)`;
        const w = `%${search.trim()}%`;
        params.push(w, w, w, w);
    }

    sql += ` ORDER BY o.created_at DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));

    const [rows] = await db.pool.query(sql, params);
    return rows;
}

async function countAllAdmin({ search, status, paymentStatus }) {
    let sql = `SELECT COUNT(*) AS total FROM orders o WHERE 1=1`;
    const params = [];
    if (status) { sql += ` AND o.status = ?`; params.push(status); }
    if (paymentStatus) { sql += ` AND o.payment_status = ?`; params.push(paymentStatus); }
    if (search) {
        sql += ` AND (o.order_number LIKE ? OR o.customer_name LIKE ? OR o.customer_mobile LIKE ? OR o.customer_email LIKE ?)`;
        const w = `%${search.trim()}%`;
        params.push(w, w, w, w);
    }
    const [rows] = await db.pool.query(sql, params);
    return rows[0]?.total || 0;
}

module.exports = {
    getActiveCatalog,
    getAdminCatalog,
    getPackageWithProduct,
    updateProduct,
    updatePackage,
    findByOrderNumber,
    findById,
    getFullOrderDetailsById,
    findByAccountId,
    findAllAdmin,
    countAllAdmin
};
