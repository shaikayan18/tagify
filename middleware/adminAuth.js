const jwt = require('jsonwebtoken');
const { unauthorized } = require('../utils/response');

function getJwtSecret() {
    return process.env.JWT_SECRET || 'fallback-super-secret-admin-jwt-key-tagify';
}

/**
 * Admin Authentication Middleware.
 * Strictly for administrator portal routes.
 * Regular customers never log in and do not use this middleware.
 */
function adminAuth(req, res, next) {
    let token = null;

    // 1. Check Authorization Bearer header
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
    }

    // 2. Fallback to cookie
    if (!token && req.cookies && req.cookies.admin_token) {
        token = req.cookies.admin_token;
    }

    if (!token) {
        return unauthorized(res, 'Administrator authentication required');
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        if (!decoded || !decoded.isAdmin) {
            return unauthorized(res, 'Access denied: Administrator privileges required');
        }
        req.admin = decoded;
        next();
    } catch (err) {
        return unauthorized(res, 'Session expired or invalid. Please sign in again.');
    }
}

module.exports = adminAuth;
