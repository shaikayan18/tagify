const logger = require('../utils/logger');

/**
 * Centralized Express error handler.
 * Register last in server.js: app.use(errorHandler)
 */
// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
    const status = err.status || 500;

    logger.error({
        err: { message: err.message, stack: err.stack },
        req: { method: req.method, url: req.url },
    }, 'Request error');

    const message = process.env.NODE_ENV === 'production' && status === 500
        ? 'Something went wrong'
        : err.message;

    res.status(status).json({
        success: false,
        ...(err.code ? { code: err.code } : {}),
        error: message
    });
};
