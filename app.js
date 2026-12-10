require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

const routes = require('./routes/routes');
const errorHandler = require('./middleware/errorHandler');

const app = express();
app.set('trust proxy', 1);

// ── Security Headers ───────────────────────────────────────────────────────
app.use(helmet({
    hsts: false,
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com", "https://checkout.razorpay.com", "'unsafe-inline'"],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
            imgSrc: ["'self'", "data:", "blob:", "https://api.qrserver.com", "https://images.unsplash.com", "https://*.razorpay.com"],
            connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
            frameSrc: ["'self'", "https://api.razorpay.com", "https://checkout.razorpay.com"],
            objectSrc: ["'none'"],
            upgradeInsecureRequests: null,
        },
    },
}));

// ── CORS ───────────────────────────────────────────────────────────────────
app.use(cors({
    origin: (origin, callback) => {
        // Allow all origins in local/LAN development and mobile scanners
        callback(null, true);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ── Cookies & Body Parsing ─────────────────────────────────────────────────
app.use(cookieParser());
app.use(express.json({
    limit: '50kb',
    verify: (req, res, buf) => {
        if (req.originalUrl === '/api/orders/webhook/razorpay') {
            req.rawBody = buf;
        }
    }
}));
app.use(express.urlencoded({ extended: true, limit: '20kb' }));

// ── SEO: Sitemap & Robots ─────────────────────────────────────────────────
app.get('/sitemap.xml', (req, res) => {
    res.type('application/xml; charset=utf-8');
    res.sendFile(path.join(__dirname, 'public', 'sitemap.xml'));
});

app.get('/robots.txt', (req, res) => {
    res.type('text/plain; charset=utf-8');
    res.sendFile(path.join(__dirname, 'public', 'robots.txt'));
});

// ── Static Files ───────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

// ── Global API Rate Limiter ────────────────────────────────────────────────
app.use('/api/', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
}));

// ── API Routes ─────────────────────────────────────────────────────────────
app.use('/api', routes);

// ── Frontend View Routes ───────────────────────────────────────────────────

// Public emergency profile scan: /u/:token
app.get('/u/:token', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'contact.html'));
});

// Safety redirect for malformed scans
app.get('/u', (req, res) => {
    res.redirect('/');
});

// Private QR management: /manage/:manageToken
app.get('/manage/:manageToken', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'manage.html'));
});

// Alias for /manage without token
app.get('/manage', (req, res) => {
    res.redirect('/recover');
});

// Recovery page
app.get('/recover', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'recover.html'));
});

// Printable card / sticker view
app.get('/print', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'print.html'));
});

// Admin portal
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/admin/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Tag generator
app.get('/generate', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'generate.html'));
});

// Order Now & Order Tracking
app.get('/order', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'order.html'));
});
app.get('/track-order', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'track-order.html'));
});

// Customer auth pages
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});
app.get('/register', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'register.html'));
});
app.get('/reset-password', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
});

// Customer dashboard (SPA – catch all sub-routes)
app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});
app.get(/^\/dashboard\/.*/, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// ── Centralized Error Handler (must be last) ───────────────────────────────
app.use(errorHandler);

module.exports = app;
