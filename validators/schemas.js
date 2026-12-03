const { z } = require('zod');

const phoneRegex = /^\+?[\d\s\-]{7,20}$/;

/** Schema for POST /api/register (Guest & Registered QR tag creation) */
const registerQRSchema = z.object({
    name: z.string().min(1, 'Name is required').max(100, 'Name is too long').trim(),
    vehicle_number: z.string().max(50, 'Vehicle number is too long').trim().optional().or(z.literal('')),
    label: z.string().max(100, 'Label is too long').trim().optional().or(z.literal('')),
    phone1: z.string().regex(phoneRegex, 'Invalid primary phone number (7-20 digits required)'),
    phone2: z.string().regex(phoneRegex, 'Invalid backup contact 1').optional().or(z.literal('')),
    phone3: z.string().regex(phoneRegex, 'Invalid backup contact 2').optional().or(z.literal('')),
    email: z.string().email('Invalid email address').toLowerCase().trim().optional().or(z.literal('')),
    notify_on_scan: z.boolean().optional().default(true),
});

/** Schema for PUT /api/manage/:manageToken (Edit profile) */
const updateProfileSchema = z.object({
    name: z.string().min(1, 'Name is required').max(100, 'Name is too long').trim(),
    vehicle_number: z.string().max(50).trim().optional().or(z.literal('')),
    label: z.string().max(100).trim().optional().or(z.literal('')),
    phone1: z.string().regex(phoneRegex, 'Invalid primary phone number'),
    phone2: z.string().regex(phoneRegex, 'Invalid backup contact 1').optional().or(z.literal('')),
    phone3: z.string().regex(phoneRegex, 'Invalid backup contact 2').optional().or(z.literal('')),
    email: z.string().email('Invalid email address').toLowerCase().trim().optional().or(z.literal('')),
    notify_on_scan: z.boolean().optional().default(true),
});

/** Schema for PATCH /api/manage/:manageToken/status (Toggle active/inactive) */
const updateStatusSchema = z.object({
    status: z.enum(['active', 'inactive']),
});

/** Schema for POST /api/report (Public abuse report) */
const reportSchema = z.object({
    token: z.string().min(1, 'QR token is required').max(64),
    reason: z.string().min(3, 'Reason must be at least 3 characters').max(200).trim(),
    details: z.string().max(1000).trim().optional(),
});

/** Schema for POST /api/recover/code */
const recoverCodeSchema = z.object({
    recovery_code: z.string().min(5, 'Recovery code is required').max(30).trim(),
});

/** Schema for POST /api/recover/email */
const recoverEmailSchema = z.object({
    email: z.string().email('Valid email is required').toLowerCase().trim(),
});

/** Schema for POST /api/auth/register (Customer Registration) */
const registerCustomerSchema = z.object({
    name: z.string().min(1, 'Full name is required').max(100).trim(),
    email: z.string().email('Valid email address is required').toLowerCase().trim(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

/** Schema for POST /api/auth/login (Customer Login) */
const loginCustomerSchema = z.object({
    email: z.string().email('Valid email address is required').toLowerCase().trim(),
    password: z.string().min(1, 'Password is required'),
});

/** Schema for POST /api/auth/forgot-password */
const forgotPasswordSchema = z.object({
    email: z.string().email('Valid email address is required').toLowerCase().trim(),
});

/** Schema for POST /api/auth/reset-password */
const resetPasswordSchema = z.object({
    token: z.string().min(10, 'Reset token is required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

/** Schema for PUT /api/auth/account (Customer Account Settings) */
const updateAccountSchema = z.object({
    name: z.string().max(100).trim().optional(),
    email: z.string().email('Valid email is required').toLowerCase().trim().optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').optional(),
});

/** Schema for DELETE /api/auth/account (Account Deletion) */
const deleteAccountSchema = z.object({
    password: z.string().min(1, 'Password confirmation is required'),
    qrAction: z.enum(['delete', 'transfer_to_guest']).default('delete'),
});

/** Schema for POST /api/dashboard/claim (Guest-to-Account QR Claiming) */
const claimQRSchema = z.object({
    credential: z.string().min(5, 'Private management link or recovery code is required').max(120).trim(),
});

/** Schema for POST /api/admin/login */
const adminLoginSchema = z.object({
    username: z.string().min(1, 'Username is required').trim(),
    password: z.string().min(1, 'Password is required'),
});

const noHeaderInjection = (val) => !/[\r\n]/.test(val);

/** Schema for POST /api/contact and POST /api/support (Public Contact Form) */
const contactSchema = z.object({
    name: z.string().min(2, 'Full name is required (at least 2 characters)').max(100, 'Name is too long').trim()
        .refine(noHeaderInjection, 'Invalid characters in name'),
    email: z.string().email('Please enter a valid email address').max(120, 'Email is too long').toLowerCase().trim()
        .refine(noHeaderInjection, 'Invalid characters in email'),
    subject: z.string().min(3, 'Subject is required (at least 3 characters)').max(150, 'Subject is too long').trim()
        .refine(noHeaderInjection, 'Invalid characters in subject'),
    category: z.string().min(2, 'Please select an enquiry category').max(80, 'Category is too long').trim()
        .refine(noHeaderInjection, 'Invalid characters in category')
        .optional()
        .default('General Question'),
    message: z.string().min(10, 'Message must be at least 10 characters').max(2000, 'Message cannot exceed 2000 characters').trim(),
    website: z.string().max(200).optional().default(''),
});

module.exports = {
    registerQRSchema,
    updateProfileSchema,
    updateStatusSchema,
    reportSchema,
    recoverCodeSchema,
    recoverEmailSchema,
    registerCustomerSchema,
    loginCustomerSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    updateAccountSchema,
    deleteAccountSchema,
    claimQRSchema,
    adminLoginSchema,
    supportSchema: contactSchema,
    contactSchema,
};
