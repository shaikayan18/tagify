require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const routes = require('./routes/routes');
const errorHandler = require('./middleware/errorHandler');

const app = express();

// ── Security Headers ───────────────────────────────────────────────────────
// Explicitly disable HSTS and upgradeInsecureRequests because server runs plain HTTP (no SSL).
// If upgradeInsecureRequests is present, browsers will automatically rewrite all fetch/image/script
// requests to https://, which instantly fails with ERR_SSL_PROTOCOL_ERROR.
app.use(helmet({
    hsts: false,
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
            imgSrc: ["'self'", "data:", "https://api.qrserver.com", "https://images.unsplash.com"],
            connectSrc: ["'self'"],
            frameSrc: ["'none'"],
            objectSrc: ["'none'"],
            upgradeInsecureRequests: null, // MUST be null to prevent upgrading HTTP to HTTPS!
        },
    },
}));

// ── CORS ───────────────────────────────────────────────────────────────────
app.use(cors({
    origin: (origin, callback) => {
        // Allow all origins in local/LAN development (localhost, 127.0.0.1, 192.168.x.x, mobile scanners)
        callback(null, true);
    },
    credentials: true,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type'],
}));

// ── Body Parsing ───────────────────────────────────────────────────────────
app.use(express.json({ limit: '10kb' }));

// ── Static Files ───────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

// ── Global Rate Limiter ────────────────────────────────────────────────────
app.use('/api/', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
}));

// ── Routes ─────────────────────────────────────────────────────────────────
app.use('/api', routes);

// ── Frontend SPA Routes ────────────────────────────────────────────────────
app.get('/u/:token', (req, res) => {
    console.log(`[Router] Hit /u/${req.params.token}`);
    res.sendFile(path.join(__dirname, 'public', 'contact.html'));
});

// Safety redirect for malformed scans
app.get('/u', (req, res) => {
    res.redirect('/');
});

// Allow /generate as alias for /generate.html
app.get('/generate', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'generate.html'));
});

// ── Centralized Error Handler (must be last) ───────────────────────────────
app.use(errorHandler);

module.exports = app;
