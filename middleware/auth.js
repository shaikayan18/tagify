const jwt = require('jsonwebtoken');
const { unauthorized } = require('../utils/response');
const logger = require('../utils/logger');

/**
 * Auth middleware — verifies JWT cookie and attaches req.user.
 */
const auth = (req, res, next) => {
    const token = req.cookies.token;
    if (!token) return unauthorized(res);

    const secret = process.env.JWT_SECRET;
    if (!secret) {
        logger.error('JWT_SECRET is not set — cannot verify tokens');
        return res.status(500).json({ success: false, error: 'Server configuration error' });
    }

    try {
        req.user = jwt.verify(token, secret);
        next();
    } catch (err) {
        res.clearCookie('token', { httpOnly: true, sameSite: 'strict' });
        return unauthorized(res, 'Invalid or expired token');
    }
};

module.exports = auth;
