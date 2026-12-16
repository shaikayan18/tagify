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
    email: z.string().trim().toLowerCase().email('Invalid email address').optional().or(z.literal('')),
    verificationToken: z.string().max(128).optional().or(z.literal('')),
    notify_on_scan: z.boolean().optional().default(true),
});

/** Schema for POST /api/guest/send-otp */
const sendOtpSchema = z.object({
    email: z.string().trim().toLowerCase().email('Please enter a valid email address').max(120),
});

/** Schema for POST /api/guest/verify-otp */
const verifyOtpSchema = z.object({
    email: z.string().trim().toLowerCase().email('Please enter a valid email address').max(120),
    otp: z.string().trim().regex(/^\d{6}$/, 'Please enter the 6-digit verification code'),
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
    email: z.string().trim().toLowerCase().email('Valid email is required'),
});

/** Schema for POST /api/auth/register (Customer Registration) */
const registerCustomerSchema = z.object({
    name: z.string().min(1, 'Full name is required').max(100).trim(),
    email: z.string().trim().toLowerCase().email('Valid email address is required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

/** Schema for POST /api/auth/login (Customer Login) */
const loginCustomerSchema = z.object({
    email: z.string().trim().toLowerCase().email('Valid email address is required'),
    password: z.string().min(1, 'Password is required'),
});

/** Schema for POST /api/auth/forgot-password */
const forgotPasswordSchema = z.object({
    email: z.string().trim().toLowerCase().email('Valid email address is required'),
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

const indianMobileRegex = /^(?:\+91[\-\s]?)?[6-9]\d{9}$/;
const indianPinRegex = /^[1-9]\d{5}$/;

const orderPreviewSchema = z.object({
    packageId: z.coerce.number().int().positive('Please select a valid package'),
});

const orderCheckoutSchema = z.object({
    packageId: z.coerce.number().int().positive('Please select a valid package'),
    qrToken: z.string().trim().max(255).optional().or(z.literal('')),
    fullName: z.string().trim().min(2, 'Full name is required (at least 2 characters)').max(120),
    mobile: z.string().trim().regex(indianMobileRegex, 'Enter a valid 10-digit Indian mobile number'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address').max(150),
    houseBuilding: z.string().trim().min(2, 'House / Building name is required').max(255),
    streetArea: z.string().trim().min(2, 'Street / Area is required').max(255),
    landmark: z.string().trim().max(255).optional().or(z.literal('')),
    city: z.string().trim().min(2, 'City is required').max(120),
    state: z.string().trim().min(2, 'State is required').max(120),
    pinCode: z.string().trim().regex(indianPinRegex, 'Enter a valid 6-digit Indian PIN code'),
});

const verifyPaymentSchema = z.object({
    orderNumber: z.string().trim().min(6).max(40),
    razorpay_order_id: z.string().trim().min(6).max(100),
    razorpay_payment_id: z.string().trim().min(6).max(100),
    razorpay_signature: z.string().trim().min(10).max(255),
});

const paymentFailedSchema = z.object({
    orderNumber: z.string().trim().min(6).max(40),
    razorpay_order_id: z.string().trim().min(6).max(100).optional(),
    status: z.enum(['PAYMENT_FAILED', 'CANCELLED']).optional().default('PAYMENT_FAILED'),
    reason: z.string().trim().max(400).optional(),
});

const trackOrderSchema = z.object({
    orderNumber: z.string().trim().min(5, 'Order ID is required').max(40),
    contact: z.string().trim().min(4, 'Enter your email or mobile number').max(150).optional(),
    trackingSecret: z.string().trim().min(10).max(128).optional(),
}).refine((d) => Boolean(d.contact || d.trackingSecret), {
    message: 'Email, mobile number, or verification key is required to view order details'
});

const adminUpdateOrderStatusSchema = z.object({
    status: z.enum(['PENDING_PAYMENT', 'PAID', 'CONFIRMED', 'PROCESSING', 'SHIPPING', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'REFUNDED', 'PAYMENT_FAILED']),
    courierName: z.string().trim().max(150).optional().or(z.literal('')),
    trackingNumber: z.string().trim().max(150).optional().or(z.literal('')),
    notes: z.string().trim().max(500).optional().or(z.literal('')),
});

const adminUpdateProductSchema = z.object({
    description: z.string().trim().min(10, 'Description must be at least 10 characters').max(2000),
    image_url: z.string().trim().min(2).max(500),
    delivery_charge_paise: z.coerce.number().int().min(0).max(500000),
    tax_rate_percent: z.coerce.number().min(0).max(50),
});

const adminUpdatePackageSchema = z.object({
    name: z.string().trim().min(2).max(120),
    price_paise: z.coerce.number().int().min(100).max(10000000),
    is_active: z.boolean(),
    badge_text: z.string().trim().max(80).optional().or(z.literal('')),
});

module.exports = {
    registerQRSchema,
    sendOtpSchema,
    verifyOtpSchema,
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
    orderPreviewSchema,
    orderCheckoutSchema,
    verifyPaymentSchema,
    paymentFailedSchema,
    trackOrderSchema,
    adminUpdateOrderStatusSchema,
    adminUpdateProductSchema,
    adminUpdatePackageSchema,
};
