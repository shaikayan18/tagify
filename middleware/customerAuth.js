const jwt = require('jsonwebtoken');
const { unauthorized } = require('../utils/response');

function getJwtSecret() {
    return process.env.JWT_SECRET || 'tagify-customer-session-secret-key-production';
}

/**
 * Customer Authentication Middleware.
 * Protects customer dashboard routes.
 * Checks Bearer header and customer_token cookie.
 */
function customerAuth(req, res, next) {
    let token = null;

    // 1. Authorization header (Bearer <token>)
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
    }

    // 2. Cookie fallback
    if (!token && req.cookies && req.cookies.customer_token) {
        token = req.cookies.customer_token;
    }

    if (!token) {
        return unauthorized(res, 'Authentication required to access this resource');
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        if (!decoded || !decoded.id) {
            return unauthorized(res, 'Invalid authentication credentials');
        }
        req.user = decoded;
        next();
    } catch (err) {
        res.clearCookie('customer_token');
        return unauthorized(res, 'Session expired. Please log in again.');
    }
}

/**
 * Optional Customer Auth Middleware.
 * If token is present and valid, attaches req.user; otherwise proceeds as guest without error.
 */
function optionalCustomerAuth(req, res, next) {
    let token = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
    }

    if (!token && req.cookies && req.cookies.customer_token) {
        token = req.cookies.customer_token;
    }

    if (token) {
        try {
            const decoded = jwt.verify(token, getJwtSecret());
            if (decoded && decoded.id) {
                req.user = decoded;
            }
        } catch (e) {
            // Ignore invalid token for optional auth
        }
    }

    next();
}

module.exports = {
    customerAuth,
    optionalCustomerAuth
};
