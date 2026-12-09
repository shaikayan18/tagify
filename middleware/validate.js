/**
 * Validation middleware factory.
 * Usage: router.post('/path', validate(myZodSchema), handler)
 */
const validate = (schema) => (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
        const message = result.error.issues[0]?.message || 'Invalid input';
        return res.status(400).json({ success: false, error: message });
    }
    req.body = result.data; // replace with parsed/coerced data
    next();
};

module.exports = validate;
