const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const { registerQRSchema } = require('../validators/schemas');
const UserService = require('../services/UserService');
const { ok, created, fail } = require('../utils/response');

// Rate limiter for public scan/call endpoints
const scanLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true });

// POST /api/register — create a QR tag (public, no auth required)
router.post('/register', validate(registerQRSchema), async (req, res, next) => {
    try {
        const result = await UserService.register(req.body, null);
        return created(res, result);
    } catch (err) { next(err); }
});

// GET /api/u/:token — public profile (no phone numbers exposed)
router.get('/u/:token', scanLimiter, async (req, res, next) => {
    try {
        console.log(`[API] Looking up profile for token: ${req.params.token}`);
        const profile = await UserService.getPublicProfile(req.params.token);

        if (!profile) {
            console.log(`[API] Profile NOT FOUND for token: ${req.params.token}`);
            return fail(res, 'Invalid token', 404);
        }

        console.log(`[API] Profile FOUND for token: ${req.params.token}`);
        return ok(res, profile);
    } catch (err) {
        console.error(`[API] Error during profile lookup: ${err.message}`);
        next(err);
    }
});

// GET /api/call/:token/:index — privacy-first phone redirect
router.get('/call/:token/:index', scanLimiter, async (req, res, next) => {
    try {
        const phone = await UserService.getPhoneForCall(req.params.token, req.params.index);
        res.redirect(`tel:${phone}`);
    } catch (err) { next(err); }
});

module.exports = router;
