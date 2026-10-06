const { z } = require('zod');

const phoneRegex = /^\+?[\d\s\-]{7,20}$/;

/** Schema for POST /api/register (QR tag creation) */
const registerQRSchema = z.object({
    name: z.string().min(1, 'Name is required').max(100, 'Name too long').trim(),
    vehicle_number: z.string().max(50).trim().optional(),
    phone1: z.string().regex(phoneRegex, 'Invalid primary phone number'),
    phone2: z.string().regex(phoneRegex, 'Invalid phone2').optional().or(z.literal('')),
    phone3: z.string().regex(phoneRegex, 'Invalid phone3').optional().or(z.literal('')),
});

/** Schema for POST /api/auth/register (account creation) */
const registerAccountSchema = z.object({
    name: z.string().max(100).trim().optional(),
    email: z.string().email('Invalid email address').toLowerCase().trim(),
    password: z
        .string()
        .min(8, 'Password must be at least 8 characters')
        .max(128, 'Password too long'),
});

/** Schema for POST /api/auth/login */
const loginSchema = z.object({
    email: z.string().email('Invalid email').toLowerCase().trim(),
    password: z.string().min(1, 'Password is required'),
});

module.exports = { registerQRSchema, registerAccountSchema, loginSchema };
