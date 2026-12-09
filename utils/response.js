/**
 * Standardized API response helpers.
 * All API responses follow: { success, data } or { success, error }
 */

const ok = (res, data, status = 200) =>
    res.status(status).json({ success: true, data });

const created = (res, data) => ok(res, data, 201);

const fail = (res, message, status = 400) =>
    res.status(status).json({ success: false, error: message });

const notFound = (res, message = 'Not found') => fail(res, message, 404);

const unauthorized = (res, message = 'Unauthorized') => fail(res, message, 401);

const serverError = (res, message = 'Internal server error') => fail(res, message, 500);

module.exports = { ok, created, fail, notFound, unauthorized, serverError };
