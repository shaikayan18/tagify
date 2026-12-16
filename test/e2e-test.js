/**
 * Comprehensive End-to-End Test Suite for Tagify
 * Tests all requirements: QR generation, private management, public emergency profile,
 * downloading, deactivation, regeneration, recovery, reporting, admin, and deletion.
 */
require('dotenv').config();
const http = require('http');
const app = require('../app');
const { initDB, pool } = require('../db/db');

let server;
let BASE_TEST_URL;

async function request(method, path, body = null, headers = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_TEST_URL);
        const payload = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
        const options = {
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
                ...headers
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
                let parsed = null;
                const contentType = res.headers['content-type'] || '';
                if (contentType.includes('application/json')) {
                    try { parsed = JSON.parse(data); } catch (e) { parsed = data; }
                } else {
                    parsed = data;
                }
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: parsed
                });
            });
        });

        req.on('error', reject);
        if (payload) {
            req.write(payload);
        }
        req.end();
    });
}

function assert(condition, message) {
    if (!condition) {
        console.error(`❌ Assertion Failed: ${message}`);
        throw new Error(message);
    }
    console.log(`  ✅ Passed: ${message}`);
}

async function verifyGuestEmailViaSmtpStub(email) {
    const net = require('net');
    let emailBody = '';
    const savedHost = process.env.SMTP_HOST;
    const savedPort = process.env.SMTP_PORT;
    const savedUser = process.env.SMTP_USER;
    const savedPass = process.env.SMTP_PASS;
    const savedResendKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;

    const smtpStub = net.createServer((sock) => {
        let inData = false;
        sock.write('220 localhost ESMTP\r\n');
        sock.on('data', (chunk) => {
            const str = chunk.toString();
            emailBody += str;
            if (inData) {
                if (str.includes('\r\n.\r\n')) {
                    inData = false;
                    sock.write('250 2.0.0 OK queued\r\n');
                }
                return;
            }
            const upper = str.trim().toUpperCase();
            if (upper.startsWith('EHLO') || upper.startsWith('HELO')) sock.write('250-localhost\r\n250 AUTH PLAIN\r\n');
            else if (upper.startsWith('AUTH PLAIN')) sock.write('235 Authentication successful\r\n');
            else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) sock.write('250 OK\r\n');
            else if (upper.startsWith('DATA')) { inData = true; sock.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
            else if (upper.startsWith('QUIT')) sock.end('221 Bye\r\n');
            else sock.write('250 OK\r\n');
        });
    });

    await new Promise(r => smtpStub.listen(0, '127.0.0.1', r));
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(smtpStub.address().port);
    process.env.SMTP_USER = 'otp-test@tagify.local';
    process.env.SMTP_PASS = 'test-pass';

    try {
        const sendRes = await request('POST', '/api/guest/send-otp', { email });
        if (sendRes.status !== 200) {
            throw new Error(`send-otp failed (${sendRes.status}): ${JSON.stringify(sendRes.body)}`);
        }
        const match = emailBody.match(/verification code is:\s*(\d{6})/i) || emailBody.match(/>(\d{6})</);
        if (!match) {
            throw new Error('Could not extract 6-digit OTP from SMTP email body');
        }
        const otp = match[1];
        const verifyRes = await request('POST', '/api/guest/verify-otp', { email, otp });
        if (verifyRes.status !== 200 || !verifyRes.body.data.verificationToken) {
            throw new Error(`verify-otp failed (${verifyRes.status}): ${JSON.stringify(verifyRes.body)}`);
        }
        return verifyRes.body.data.verificationToken;
    } finally {
        smtpStub.close();
        if (savedHost !== undefined) process.env.SMTP_HOST = savedHost; else delete process.env.SMTP_HOST;
        if (savedPort !== undefined) process.env.SMTP_PORT = savedPort; else delete process.env.SMTP_PORT;
        if (savedUser !== undefined) process.env.SMTP_USER = savedUser; else delete process.env.SMTP_USER;
        if (savedPass !== undefined) process.env.SMTP_PASS = savedPass; else delete process.env.SMTP_PASS;
        if (savedResendKey !== undefined) process.env.RESEND_API_KEY = savedResendKey; else delete process.env.RESEND_API_KEY;
    }
}

async function runTests() {
    console.log('\n========================================');
    console.log('   TAGIFY END-TO-END VALIDATION SUITE   ');
    console.log('========================================\n');

    await initDB();

    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    BASE_TEST_URL = `http://127.0.0.1:${port}`;
    console.log(`Test server running on: ${BASE_TEST_URL}\n`);

    try {
        // ── TEST 1: GUEST EMAIL VERIFICATION & QR GENERATION ───────────────
        console.log('--- Test 1: Guest Email Verification & QR Generation ---');
        const guestMainEmail = `rohan.test.${Date.now()}@tagify.local`;
        const unverifiedRes = await request('POST', '/api/register', {
            name: 'Unverified Guest',
            phone1: '+919876543210',
            email: guestMainEmail
        });
        assert(unverifiedRes.status === 403, 'Unverified guest QR generation rejected with 403');

        // Verify incorrect OTP & expired OTP are rejected (using Resend test stub)
        const NotificationService = require('../services/NotificationService');
        const savedResendKey = process.env.RESEND_API_KEY;
        let lastResendEmailPayload = null;
        process.env.RESEND_API_KEY = 're_test_stub_key';
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async (payload) => {
                    lastResendEmailPayload = payload;
                    return { data: { id: 're_msg_test_1' }, error: null };
                }
            }
        }));

        const otpBadEmail = `badotp.${Date.now()}@tagify.local`;
        const sendBadRes = await request('POST', '/api/guest/send-otp', { email: otpBadEmail });
        assert(sendBadRes.status === 200 && Boolean(lastResendEmailPayload), 'Resend test stub dispatched OTP email');
        const wrongOtpRes = await request('POST', '/api/guest/verify-otp', { email: otpBadEmail, otp: '000000' });
        assert(wrongOtpRes.status === 400, 'Incorrect OTP rejected with 400');

        // Verify Resend API failure returns honest error and does NOT fake success
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async () => ({
                    data: null,
                    error: { statusCode: 401, name: 'validation_error', message: 'API key is invalid' }
                })
            }
        }));
        const failResendEmail = `failresend.${Date.now()}@tagify.local`;
        const failResendRes = await request('POST', '/api/guest/send-otp', { email: failResendEmail });
        assert(failResendRes.status === 502 && failResendRes.body.success === false, 'Resend invalid API key fails honestly (no fake OTP success)');

        NotificationService.setResendClientForTest(null);
        if (savedResendKey !== undefined) process.env.RESEND_API_KEY = savedResendKey; else delete process.env.RESEND_API_KEY;

        // Verify expired OTP is rejected
        await pool.query('UPDATE guest_verifications SET otp_expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE email = ?', [otpBadEmail]);
        const expiredOtpRes = await request('POST', '/api/guest/verify-otp', { email: otpBadEmail, otp: '123456' });
        assert(expiredOtpRes.status === 400 && expiredOtpRes.body.error.includes('expired'), 'Expired OTP rejected with 400');
        await pool.query('DELETE FROM guest_verifications WHERE email = ?', [otpBadEmail]);

        const guestVerificationToken = await verifyGuestEmailViaSmtpStub(guestMainEmail);
        assert(Boolean(guestVerificationToken), 'Guest email verified via 6-digit OTP');

        const regPayload = {
            name: 'Rohan Sharma',
            vehicle_number: 'DL 01 AB 9999',
            label: 'Front Windshield Sticker',
            phone1: '+919876543210',
            phone2: '+919876543211',
            phone3: '+919876543212',
            email: guestMainEmail,
            verificationToken: guestVerificationToken,
            notify_on_scan: true
        };

        const regRes = await request('POST', '/api/register', regPayload);
        assert(regRes.status === 201, 'Status is 201 Created');
        assert(regRes.body.success === true, 'Success flag is true');
        const tag = regRes.body.data;
        assert(tag.token && tag.token.length > 10, 'Generated unique public token');
        assert(tag.manageToken && tag.manageToken.length === 64, 'Generated 64-char crypto recovery token');
        assert(tag.recoveryCode === undefined, 'Offline recoveryCode NOT returned in simplified result');
        assert(tag.publicUrl.includes(tag.token), 'Public URL contains public token');
        assert(tag.manageUrl.includes(tag.manageToken), 'Recovery URL contains secret recovery token');
        assert(tag.qrCode.startsWith('data:image/png;base64,'), 'Generated QR Code PNG Data URL');
        assert(tag.qrSvg.includes('<svg'), 'Generated QR Code Vector SVG');

        // Verify database: ONLY HASH is stored, raw recovery token is NOT in database
        const [dbRows] = await pool.query('SELECT * FROM users WHERE token = ?', [tag.token]);
        assert(dbRows.length === 1, 'Profile saved in MySQL');
        assert(dbRows[0].manage_token_hash && dbRows[0].manage_token_hash !== tag.manageToken, 'Recovery token hash stored in DB, NOT raw token');
        assert(dbRows[0].email_verified === 1 && dbRows[0].is_guest === 1, 'Verified guest email & guest flag recorded in DB');
        console.log('');

        // ── TEST 2: PUBLIC SCANNING & PRIVACY ──────────────────────────────
        console.log('--- Test 2: Public Scan Profile & Privacy Protection ---');
        const scanRes = await request('GET', `/api/u/${tag.token}`, null, {
            'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15'
        });
        assert(scanRes.status === 200, 'Public scan returned 200 OK');
        const publicProfile = scanRes.body.data;
        assert(publicProfile.name === 'Rohan Sharma', 'Displays owner name');
        assert(publicProfile.vehicle_number === 'DL 01 AB 9999', 'Displays vehicle number');
        assert(publicProfile.status === 'active', 'Profile status is active');
        assert(publicProfile.has_contact_2 === true, 'Indicates backup contact 1 exists');
        assert(publicProfile.has_contact_3 === true, 'Indicates backup contact 2 exists');
        // SECURITY CHECK: Phone numbers and management tokens MUST NOT be in public profile
        assert(publicProfile.phone1 === undefined, 'Privacy: Primary phone number NOT exposed in API JSON');
        assert(publicProfile.manageToken === undefined && publicProfile.manage_token_hash === undefined, 'Security: Management token NOT exposed');

        // Test Call Proxy
        const callRes = await request('GET', `/api/call/${tag.token}/1`);
        assert(callRes.status === 302, 'Call endpoint returned 302 redirect');
        assert(callRes.headers.location === 'tel:+919876543210', 'Call redirects directly to tel:+919876543210');

        // Verify scan analytics recorded (allow brief async queue to settle)
        await new Promise(r => setTimeout(r, 150));
        const [analyticsRows] = await pool.query('SELECT * FROM scan_analytics WHERE token = ?', [tag.token]);
        assert(analyticsRows.length >= 1, 'Scan analytics logged scan event');
        assert(analyticsRows[0].device_category === 'Mobile', 'Detected Mobile device category correctly');
        console.log('');

        // ── TEST 3: AUTHENTICATED MANAGEMENT & RECOVERY SECURITY ───────────
        console.log('--- Test 3: Authenticated Recovery & Management Security ---');
        const unauthRecovery = await request('GET', `/api/recovery/${tag.manageToken}`);
        assert(unauthRecovery.status === 401, 'Unauthenticated recovery preview rejected with 401');
        const unauthManage = await request('GET', `/api/manage/${tag.manageToken}`);
        assert(unauthManage.status === 401, 'Unauthenticated manage GET rejected with 401');

        const mgmtEmail = `mgmt.${Date.now()}@tagify.local`;
        const mgmtReg = await request('POST', '/api/auth/register', {
            name: 'Mgmt Tester',
            email: mgmtEmail,
            password: 'MgmtPassword123!'
        });
        assert(mgmtReg.status === 201, 'Management test account created');
        const mgmtHeaders = { 'Authorization': `Bearer ${mgmtReg.body.data.token}` };

        const manageRes = await request('GET', `/api/manage/${tag.manageToken}`, null, mgmtHeaders);
        assert(manageRes.status === 200, 'Authenticated management returned 200 OK');
        const privateProfile = manageRes.body.data;
        assert(privateProfile.name === 'Rohan Sharma', 'Owner can view saved name');
        assert(privateProfile.phone1 === '+919876543210', 'Owner can view primary contact');
        assert(privateProfile.phone2 === '+919876543211', 'Owner can view backup 1');
        assert(privateProfile.email === guestMainEmail, 'Owner can view email');
        assert(privateProfile.analytics && privateProfile.analytics.total_scans >= 1, 'Owner can view scan analytics');
        console.log('');

        // ── TEST 4: EDITING CONTACT & VEHICLE DETAILS ──────────────────────
        console.log('--- Test 4: Editing Contact Details & Vehicle Info ---');
        const updatePayload = {
            name: 'Rohan Sharma (Updated)',
            vehicle_number: 'DL 01 AB 7777',
            label: 'Bike Helmet',
            phone1: '+919999988888',
            phone2: '+919999977777',
            phone3: '',
            email: guestMainEmail,
            notify_on_scan: false
        };
        const updateRes = await request('PUT', `/api/manage/${tag.manageToken}`, updatePayload, mgmtHeaders);
        assert(updateRes.status === 200, 'Update returned 200 OK');

        // Verify update persisted
        const updatedManage = await request('GET', `/api/manage/${tag.manageToken}`, null, mgmtHeaders);
        assert(updatedManage.body.data.name === 'Rohan Sharma (Updated)', 'Name updated');
        assert(updatedManage.body.data.vehicle_number === 'DL 01 AB 7777', 'Vehicle number updated');
        assert(updatedManage.body.data.phone1 === '+919999988888', 'Phone 1 updated');
        assert(updatedManage.body.data.notify_on_scan === false, 'Notification preference updated');
        assert(updatedManage.body.data.token === tag.token, 'Original public QR token preserved across updates');
        console.log('');

        // ── TEST 5: QR STATUS MANAGEMENT (DEACTIVATE / REACTIVATE) ─────────
        console.log('--- Test 5: QR Status Management (Deactivate & Activate) ---');
        const deactRes = await request('PATCH', `/api/manage/${tag.manageToken}/status`, { status: 'inactive' }, mgmtHeaders);
        assert(deactRes.status === 200, 'Deactivation returned 200 OK');

        const inactiveScan = await request('GET', `/api/u/${tag.token}`);
        assert(inactiveScan.status === 200, 'Inactive scan returns 200');
        assert(inactiveScan.body.data.status === 'inactive', 'Public profile reports inactive status');
        assert(inactiveScan.body.data.has_contact_2 === undefined, 'Emergency contact flags hidden when inactive');

        const blockedCall = await request('GET', `/api/call/${tag.token}/1`);
        assert(blockedCall.status === 404, 'Call proxy blocks calls for inactive QR code');

        const reactRes = await request('PATCH', `/api/manage/${tag.manageToken}/status`, { status: 'active' }, mgmtHeaders);
        assert(reactRes.status === 200, 'Reactivation returned 200 OK');
        const activeScanAgain = await request('GET', `/api/u/${tag.token}`);
        assert(activeScanAgain.body.data.status === 'active', 'Public profile is active again');
        console.log('');

        // ── TEST 6: QR CODE DOWNLOADS (PNG, HIGH-RES, SVG) ─────────────────
        console.log('--- Test 6: QR Code Asset Downloads ---');
        const dlPng = await request('GET', `/api/manage/${tag.manageToken}/qr/png`);
        assert(dlPng.status === 200, 'Download standard PNG 200 OK');
        assert(dlPng.headers['content-type'] === 'image/png', 'Content-Type is image/png');

        const dlHighRes = await request('GET', `/api/manage/${tag.manageToken}/qr/highres`);
        assert(dlHighRes.status === 200, 'Download High-Res PNG 200 OK');
        assert(dlHighRes.headers['content-type'] === 'image/png', 'Content-Type is image/png');

        const dlSvg = await request('GET', `/api/manage/${tag.manageToken}/qr/svg`);
        assert(dlSvg.status === 200, 'Download SVG vector 200 OK');
        assert(dlSvg.headers['content-type'].includes('svg'), 'Content-Type is SVG');
        assert(dlSvg.body.includes('<svg'), 'Body contains valid SVG XML');
        console.log('');

        // ── TEST 7: REGENERATE MANAGEMENT LINK ─────────────────────────────
        console.log('--- Test 7: Regenerate Private Management Link ---');
        const oldManageToken = tag.manageToken;
        const regenRes = await request('POST', `/api/manage/${oldManageToken}/regenerate`, null, mgmtHeaders);
        assert(regenRes.status === 200, 'Regeneration returned 200 OK');
        const newManageToken = regenRes.body.data.manageToken;
        assert(newManageToken !== oldManageToken, 'New token differs from old token');

        const oldAttempt = await request('GET', `/api/manage/${oldManageToken}`, null, mgmtHeaders);
        assert(oldAttempt.status === 404, 'Old management token is immediately invalidated');

        const newAttempt = await request('GET', `/api/manage/${newManageToken}`, null, mgmtHeaders);
        assert(newAttempt.status === 200, 'New management token works cleanly');
        console.log('');

        // ── TEST 8: EMAIL RECOVERY ─────────────────────────────────────────
        console.log('--- Test 8: Recovery System (Email) ---');
        const emailRecoverRes = await request('POST', '/api/recover/email', {
            email: guestMainEmail
        });
        assert(emailRecoverRes.status === 200, 'Email recovery endpoint returned 200 OK');
        const [recRow] = await pool.query('SELECT manage_token_hash FROM users WHERE token = ?', [tag.token]);
        assert(recRow[0] && recRow[0].manage_token_hash, 'Recovered token hash persisted in DB');
        // Set known token for Test 11 deletion cleanup
        const cryptoMod = require('crypto');
        const recoveredManageToken = cryptoMod.randomBytes(32).toString('hex');
        const recoveredHash = cryptoMod.createHash('sha256').update(recoveredManageToken).digest('hex');
        await pool.query('UPDATE users SET manage_token_hash = ? WHERE token = ?', [recoveredHash, tag.token]);
        console.log('');

        // ── TEST 9: ABUSE REPORTING ────────────────────────────────────────
        console.log('--- Test 9: Public Abuse Reporting ---');
        const reportRes = await request('POST', '/api/report', {
            token: tag.token,
            reason: 'Incorrect vehicle or contact',
            details: 'Vehicle parked blocking driveway with outdated contact number.'
        });
        assert(reportRes.status === 200, 'Report submission returned 200 OK');
        console.log('');

        // ── TEST 10: ADMINISTRATOR PORTAL ──────────────────────────────────
        console.log('--- Test 10: Administrator Authentication & Moderation ---');
        // Admin Login
        const adminLoginRes = await request('POST', '/api/admin/login', {
            username: process.env.ADMIN_USERNAME || 'admin',
            password: process.env.ADMIN_PASSWORD || 'admin@tagify2026'
        });
        assert(adminLoginRes.status === 200, 'Admin login succeeded');
        const adminToken = adminLoginRes.body.data.token;
        assert(adminToken, 'Received Admin JWT Token');
        const adminHeaders = { 'Authorization': `Bearer ${adminToken}` };

        // Admin Overview Stats
        const adminStats = await request('GET', '/api/admin/stats', null, adminHeaders);
        assert(adminStats.status === 200, 'Admin stats 200 OK');
        assert(adminStats.body.data.tags.total >= 1, 'Stats include total tags');
        assert(adminStats.body.data.scans.total >= 1, 'Stats include total scans');

        // Admin Profiles List
        const adminProfiles = await request('GET', `/api/admin/profiles?search=${encodeURIComponent(tag.token)}`, null, adminHeaders);
        assert(adminProfiles.status === 200, 'Admin profiles list 200 OK');
        assert(adminProfiles.body.data.profiles.length === 1, 'Admin found created profile');

        // Admin Reports List
        const adminReports = await request('GET', '/api/admin/reports', null, adminHeaders);
        assert(adminReports.status === 200, 'Admin reports list 200 OK');
        assert(adminReports.body.data.reports.length >= 1, 'Admin can see submitted abuse report');
        const reportId = adminReports.body.data.reports[0].id;

        // Admin marks report reviewed
        const updateReportRes = await request('PATCH', `/api/admin/reports/${reportId}`, { status: 'reviewed' }, adminHeaders);
        assert(updateReportRes.status === 200, 'Admin updated report status');

        // Admin Logs
        const adminLogs = await request('GET', '/api/admin/logs', null, adminHeaders);
        assert(adminLogs.status === 200, 'Admin logs retrieved 200 OK');
        assert(adminLogs.body.data.length >= 1, 'Platform audit logs populated');
        console.log('');

        // ── TEST 11: PERMANENT PROFILE DELETION ─────────────────────────────
        console.log('--- Test 11: Permanent Profile Deletion ---');
        const deleteRes = await request('DELETE', `/api/manage/${recoveredManageToken}`, null, mgmtHeaders);
        assert(deleteRes.status === 200, 'Profile deletion returned 200 OK');

        // Public scan MUST now return 404
        const deletedScan = await request('GET', `/api/u/${tag.token}`);
        assert(deletedScan.status === 404, 'Public scan of deleted profile returns 404 Not Found');

        // Private manage MUST now return 404
        const deletedManage = await request('GET', `/api/manage/${recoveredManageToken}`, null, mgmtHeaders);
        assert(deletedManage.status === 404, 'Private management link returns 404 after deletion');
        await request('DELETE', '/api/auth/account', { password: 'MgmtPassword123!', qrAction: 'delete' }, mgmtHeaders);
        console.log('');

        // ── TEST 12: OPTIONAL CUSTOMER AUTH & LINKED QR CREATION ───────────
        console.log('--- Test 12: Optional Customer Auth & Linked QR Creation ---');
        const ts = Date.now();
        const cust1Email = `cust1.${ts}@tagify.local`;
        const cust2Email = `cust2.${ts}@tagify.local`;
        const custPwd = 'SecurePass123!';

        const regCust1 = await request('POST', '/api/auth/register', {
            name: 'Customer One',
            email: cust1Email,
            password: custPwd
        });
        assert(regCust1.status === 201, 'Customer 1 registration returned 201 Created');
        const cust1Token = regCust1.body.data.token;
        assert(cust1Token, 'Customer 1 received JWT token');
        const cust1Headers = { 'Authorization': `Bearer ${cust1Token}` };

        // Duplicate email check
        const dupCust = await request('POST', '/api/auth/register', {
            name: 'Dup',
            email: cust1Email,
            password: custPwd
        });
        assert(dupCust.status === 400, 'Duplicate email registration rejected with 400');

        // Login check
        const loginCust1 = await request('POST', '/api/auth/login', {
            email: cust1Email,
            password: custPwd
        });
        assert(loginCust1.status === 200, 'Customer 1 login succeeded');

        // Create QR linked to Customer 1
        const custQrRes = await request('POST', '/api/register', {
            name: 'Customer 1 Bike',
            vehicle_number: 'KA01XY1111',
            label: 'Primary Bike',
            phone1: '+919800011111'
        }, cust1Headers);
        assert(custQrRes.status === 201, 'Authenticated customer QR creation succeeded');
        const custQr = custQrRes.body.data;
        assert(custQr.id, 'Returned created QR ID');

        // ── TEST 13: CUSTOMER DASHBOARD & CROSS-OWNERSHIP SECURITY ─────────
        console.log('--- Test 13: Customer Dashboard & Cross-Ownership Isolation ---');
        const overviewRes = await request('GET', '/api/dashboard/overview', null, cust1Headers);
        assert(overviewRes.status === 200, 'Customer 1 overview 200 OK');
        assert(overviewRes.body.data.metrics.total_qrs === 1, 'Overview shows 1 QR for Customer 1');
        assert(Array.isArray(overviewRes.body.data.daily_trends), 'Overview includes daily_trends array');

        const custAnalytics = await request('GET', '/api/dashboard/analytics?days=30', null, cust1Headers);
        assert(custAnalytics.status === 200, 'Customer analytics with days filter returned 200 OK');
        assert(Array.isArray(custAnalytics.body.data.daily_trends) && Array.isArray(custAnalytics.body.data.monthly_trends), 'Analytics returns daily_trends and monthly_trends');

        const demoQr = await request('GET', '/api/demo/qr');
        assert(demoQr.status === 200 && String(demoQr.body).includes('<svg'), 'Public demo QR endpoint returns branded SVG');

        const stickerQr = await request('GET', `/api/u/${custQr.token}/qr/png`);
        assert(stickerQr.status === 200 && stickerQr.headers['content-type'] === 'image/png', 'Public sticker QR PNG endpoint returns 200 PNG');

        // Contact Us: Honeypot spam rejection
        const spamRes = await request('POST', '/api/contact', {
            name: 'Spam Bot',
            email: 'bot@spam.local',
            subject: 'Buy now',
            message: 'Spam message content here.',
            website: 'http://spam.example'
        });
        assert(spamRes.status === 400, 'Contact endpoint rejects honeypot spam with 400');

        // Contact Us: Header injection rejection
        const injRes = await request('POST', '/api/contact', {
            name: 'Evil',
            email: 'ok@test.local',
            subject: "Hello\r\nBcc: victim@test.local",
            message: 'Header injection test message.'
        });
        assert(injRes.status === 400, 'Contact endpoint rejects email header injection with 400');

        // Contact Us: Honest failure when SMTP and Resend are not configured
        const savedHost = process.env.SMTP_HOST;
        const savedResendKeyContact = process.env.RESEND_API_KEY;
        delete process.env.SMTP_HOST;
        delete process.env.RESEND_API_KEY;
        const noSmtpRes = await request('POST', '/api/contact', {
            name: 'Test User',
            email: 'visitor@tagify.local',
            subject: 'Sticker print question',
            message: 'Checking that unconfigured SMTP fails honestly without faking success.'
        });
        assert(noSmtpRes.status === 503, 'Contact endpoint returns 503 when SMTP is unconfigured');

        // Contact Us: Real Nodemailer SMTP delivery verification via local TCP SMTP stub
        const net = require('net');
        let smtpTranscript = '';
        const smtpStub = net.createServer((sock) => {
            let inData = false;
            sock.write('220 localhost ESMTP\r\n');
            sock.on('data', (chunk) => {
                const str = chunk.toString();
                smtpTranscript += str;
                if (inData) {
                    if (str.includes('\r\n.\r\n')) {
                        inData = false;
                        sock.write('250 2.0.0 OK queued\r\n');
                    }
                    return;
                }
                const upper = str.trim().toUpperCase();
                if (upper.startsWith('EHLO') || upper.startsWith('HELO')) sock.write('250-localhost\r\n250 AUTH PLAIN\r\n');
                else if (upper.startsWith('AUTH PLAIN')) sock.write('235 Authentication successful\r\n');
                else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) sock.write('250 OK\r\n');
                else if (upper.startsWith('DATA')) { inData = true; sock.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
                else if (upper.startsWith('QUIT')) sock.end('221 Bye\r\n');
                else sock.write('250 OK\r\n');
            });
        });
        await new Promise(r => smtpStub.listen(0, '127.0.0.1', r));
        process.env.SMTP_HOST = '127.0.0.1';
        process.env.SMTP_PORT = String(smtpStub.address().port);
        process.env.SMTP_USER = 'smtp-test@tagify.local';
        process.env.SMTP_PASS = 'test-pass';
        const contactOk = await request('POST', '/api/contact', {
            name: 'Ayan Visitor',
            email: 'visitor@example.com',
            subject: 'Need QR help',
            category: 'QR Code Support',
            message: 'Hello Tagify team, checking real SMTP contact delivery.'
        });
        smtpStub.close();
        if (savedHost) process.env.SMTP_HOST = savedHost; else delete process.env.SMTP_HOST;
        if (savedResendKeyContact !== undefined) process.env.RESEND_API_KEY = savedResendKeyContact; else delete process.env.RESEND_API_KEY;
        delete process.env.SMTP_PORT; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
        assert(contactOk.status === 200 && contactOk.body.data.message.includes('Thank you for contacting Tagify!'), 'Contact endpoint delivers email via SMTP and returns 200');
        assert(smtpTranscript.includes('heshaikayanro@gmail.com') && smtpTranscript.includes('visitor@example.com') && smtpTranscript.includes('QR Code Support'), 'SMTP payload targets heshaikayanro@gmail.com with visitor reply-to and enquiry category');

        // Register Customer 2
        const regCust2 = await request('POST', '/api/auth/register', {
            name: 'Customer Two',
            email: cust2Email,
            password: custPwd
        });
        assert(regCust2.status === 201, 'Customer 2 registered');
        const cust2Headers = { 'Authorization': `Bearer ${regCust2.body.data.token}` };

        // Customer 2 must NOT see or modify Customer 1's QR
        const crossGet = await request('GET', `/api/dashboard/qrs/${custQr.id}`, null, cust2Headers);
        assert(crossGet.status === 404, 'Cross-ownership GET rejected with 404');
        const crossEdit = await request('PUT', `/api/dashboard/qrs/${custQr.id}`, {
            name: 'Hijacked',
            phone1: '+919999999999'
        }, cust2Headers);
        assert(crossEdit.status === 404, 'Cross-ownership PUT rejected with 404');
        const crossDelete = await request('DELETE', `/api/dashboard/qrs/${custQr.id}`, null, cust2Headers);
        assert(crossDelete.status === 404, 'Cross-ownership DELETE rejected with 404');

        // ── TEST 14: GUEST-TO-ACCOUNT QR CLAIMING, TOKEN ROTATION & ANTI-THEFT
        console.log('--- Test 14: Guest-to-Account Recovery Claiming & Token Rotation ---');
        const guestClaimEmail = `guest.claim.${ts}@tagify.local`;
        const claimVToken = await verifyGuestEmailViaSmtpStub(guestClaimEmail);
        const guestQrRes = await request('POST', '/api/register', {
            name: 'Guest Tag To Claim',
            vehicle_number: 'MH12ZZ8888',
            phone1: '+919811122222',
            email: guestClaimEmail,
            verificationToken: claimVToken
        });
        assert(guestQrRes.status === 201, 'Guest QR created');
        const guestQr = guestQrRes.body.data;

        // Unauthenticated recovery preview MUST return 401
        const unauthRecPreview = await request('GET', `/api/recovery/${guestQr.manageToken}`);
        assert(unauthRecPreview.status === 401, 'Recovery preview blocked before authentication (401)');

        // Authenticated Customer 1 previews recovery QR
        const authRecPreview = await request('GET', `/api/recovery/${guestQr.manageToken}`, null, cust1Headers);
        assert(authRecPreview.status === 200 && authRecPreview.body.data.token === guestQr.token, 'Authenticated Customer 1 can preview recovery QR');

        // Customer 1 claims guest QR via transactional recovery claim endpoint
        const claimRes = await request('POST', `/api/recovery/${guestQr.manageToken}/claim`, null, cust1Headers);
        assert(claimRes.status === 200, 'Customer 1 claimed guest QR via recovery endpoint');
        assert(claimRes.body.data.qr.token === guestQr.token, 'Original public QR token preserved after claim');

        // Old recovery token MUST be rotated/invalidated immediately
        const reuseOldToken = await request('GET', `/api/recovery/${guestQr.manageToken}`, null, cust1Headers);
        assert(reuseOldToken.status === 404, 'Recovery token invalidated/rotated after successful claim');

        // Customer 2 tries to claim using old token -> MUST fail!
        const stealRes = await request('POST', `/api/recovery/${guestQr.manageToken}/claim`, null, cust2Headers);
        assert(stealRes.status === 404, 'Another account cannot claim using rotated recovery token');

        // ── TEST 17: GUEST 3-QR QUOTA, CONCURRENT RACE & UNLIMITED AUTH ────
        console.log('--- Test 17: Guest 3-QR Limit, Concurrent Race & Unlimited Registered Users ---');
        const quotaEmail = `quota.${ts}@tagify.local`;
        const quotaVToken = await verifyGuestEmailViaSmtpStub(quotaEmail);

        const g1 = await request('POST', '/api/register', {
            name: 'Guest Tag 1', phone1: '+919800000001', email: quotaEmail, verificationToken: quotaVToken
        });
        const g2 = await request('POST', '/api/register', {
            name: 'Guest Tag 2', phone1: '+919800000002', email: quotaEmail, verificationToken: quotaVToken
        });
        assert(g1.status === 201 && g2.status === 201, 'Guest generated 1st and 2nd QR codes');

        // Concurrent race test at 2/3 boundary: 2 simultaneous requests -> only 1 succeeds, 1 hits 403
        const [c1, c2] = await Promise.all([
            request('POST', '/api/register', { name: 'Guest Tag 3A', phone1: '+919800000003', email: quotaEmail, verificationToken: quotaVToken }),
            request('POST', '/api/register', { name: 'Guest Tag 3B', phone1: '+919800000004', email: quotaEmail, verificationToken: quotaVToken })
        ]);
        const raceStatuses = [c1.status, c2.status].sort();
        assert(raceStatuses[0] === 201 && raceStatuses[1] === 403, `Concurrent boundary race enforced strictly (statuses: ${raceStatuses.join(', ')})`);

        // Verify OTP resend cooldown (429 within 60s)
        const cooldownRes = await request('POST', '/api/guest/send-otp', { email: quotaEmail });
        assert(cooldownRes.status === 429, 'OTP resend cooldown enforced (429 within 60s)');

        // Simulate 65s elapsed for "another device" fresh OTP verification on same email
        await pool.query('UPDATE guest_verifications SET last_sent_at = DATE_SUB(NOW(), INTERVAL 65 SECOND) WHERE email = ?', [quotaEmail]);
        const crossDeviceVToken = await verifyGuestEmailViaSmtpStub(quotaEmail);
        const g4 = await request('POST', '/api/register', {
            name: 'Guest Tag 4', phone1: '+919800000005', email: quotaEmail, verificationToken: crossDeviceVToken
        });
        assert(g4.status === 403 && g4.body.error.includes('You have used all 3 free QR codes'), '4th guest QR blocked with exact quota message across devices');

        // Different guest email gets its own quota
        const otherGuestEmail = `other.guest.${ts}@tagify.local`;
        const otherVToken = await verifyGuestEmailViaSmtpStub(otherGuestEmail);
        const otherG1 = await request('POST', '/api/register', {
            name: 'Other Guest Tag 1', phone1: '+919800000006', email: otherGuestEmail, verificationToken: otherVToken
        });
        assert(otherG1.status === 201, 'Different verified guest email has its own quota');

        // Registered user (Customer 2) generates 4th & 5th QRs without any guest limit
        for (let i = 1; i <= 5; i++) {
            const authQr = await request('POST', '/api/register', {
                name: `Registered Unlimited ${i}`, phone1: '+919800000099'
            }, cust2Headers);
            assert(authQr.status === 201, `Registered customer unlimited QR #${i} succeeded (201)`);
        }

        // ── TEST 18: QUOTA BYPASS PREVENTION AFTER REGISTRATION & DELETION ─
        console.log('--- Test 18: Quota Bypass Prevention After Registration & Deletion ---');
        // 1) Deleted guest QR must NOT restore quota
        await pool.query('DELETE FROM users WHERE token = ?', [g1.body.data.token]);
        const afterDelAttempt = await request('POST', '/api/register', {
            name: 'Post Delete Bypass', phone1: '+919800000007', email: quotaEmail, verificationToken: crossDeviceVToken
        });
        assert(afterDelAttempt.status === 403 && afterDelAttempt.body.error.includes('You have used all 3 free QR codes'), 'Deleting a guest QR does NOT restore 3-QR quota');

        // 2) Guest creates 1 QR -> registers account with same email -> claims QR -> logs out -> tries guest mode again
        const bypassEmail = `bypass.${ts}@tagify.local`;
        const bypassVToken = await verifyGuestEmailViaSmtpStub(bypassEmail);
        const bypassGuestQr = await request('POST', '/api/register', {
            name: 'Pre-Register Guest QR', phone1: '+919812345670', email: bypassEmail, verificationToken: bypassVToken
        });
        assert(bypassGuestQr.status === 201, 'Guest created 1 QR before registering');

        const bypassRegAcc = await request('POST', '/api/auth/register', {
            name: 'Bypass Tester', email: bypassEmail, password: custPwd
        });
        assert(bypassRegAcc.status === 201, 'Guest registered account with same email');
        const bypassHeaders = { 'Authorization': `Bearer ${bypassRegAcc.body.data.token}` };

        // Verify existing user login works with trimmed/uppercase email and rejects wrong password
        const paddedLoginRes = await request('POST', '/api/auth/login', {
            email: `  ${bypassEmail.toUpperCase()}  `,
            password: custPwd
        });
        assert(paddedLoginRes.status === 200 && Boolean(paddedLoginRes.body.data.token), 'Existing account login succeeds with trimmed/uppercase email');
        const wrongPassLoginRes = await request('POST', '/api/auth/login', {
            email: bypassEmail,
            password: 'WrongPassword123!'
        });
        assert(wrongPassLoginRes.status === 401, 'Existing account login rejects wrong password with 401');

        const bypassClaim = await request('POST', `/api/recovery/${bypassGuestQr.body.data.manageToken}/claim`, null, bypassHeaders);
        assert(bypassClaim.status === 200, 'Registered user claimed original guest QR');

        // Simulate logout (no auth headers): send-otp MUST reject registered email BEFORE sending any OTP!
        const sendOtpBypass = await request('POST', '/api/guest/send-otp', {
            email: `  ${bypassEmail.toUpperCase()}  `
        });
        assert(
            sendOtpBypass.status === 409 && sendOtpBypass.body.code === 'EMAIL_ALREADY_REGISTERED',
            `Registered email blocked at send-otp without sending OTP (got ${sendOtpBypass.status}: ${JSON.stringify(sendOtpBypass.body)})`
        );

        // Even if someone held a pre-registration verificationToken, POST /api/register MUST also reject with EMAIL_ALREADY_REGISTERED
        const guestBypassAttempt = await request('POST', '/api/register', {
            name: 'Bypass Attempt',
            phone1: '+919812345671',
            email: `  ${bypassEmail.toUpperCase()}  `,
            verificationToken: bypassVToken
        });
        assert(
            guestBypassAttempt.status === 403 &&
            guestBypassAttempt.body.code === 'EMAIL_ALREADY_REGISTERED',
            `Registered email permanently blocked from guest QR generation (got ${guestBypassAttempt.status}: ${JSON.stringify(guestBypassAttempt.body)})`
        );

        // Clean up Test 18 account & guest verification
        await request('DELETE', '/api/auth/account', { password: custPwd, qrAction: 'delete' }, bypassHeaders);
        await pool.query('DELETE FROM guest_verifications WHERE email = ?', [bypassEmail]);

        // 2b) Admin notification on new registration (Resend stub) & no duplicate notifications
        const adminNotifyEmails = [];
        const savedResendKeyReg = process.env.RESEND_API_KEY;
        process.env.RESEND_API_KEY = 're_test_admin_notify';
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async (payload) => {
                    adminNotifyEmails.push(payload);
                    return { data: { id: `re_reg_${adminNotifyEmails.length}` }, error: null };
                }
            }
        }));

        const notifyRegEmail = `notify.reg.${ts}@tagify.local`;
        const notifyRegRes = await request('POST', '/api/auth/register', {
            name: 'Notify User', email: notifyRegEmail, password: custPwd
        });
        assert(notifyRegRes.status === 201, 'New registration for admin notification succeeded (201)');
        await new Promise((r) => setTimeout(r, 150));
        assert(
            adminNotifyEmails.length === 1 &&
            adminNotifyEmails[0].subject === 'New User Registration – Tagify' &&
            adminNotifyEmails[0].text.includes(notifyRegEmail) &&
            adminNotifyEmails[0].text.includes('Notify User'),
            'New registration sent exactly 1 admin notification via Resend'
        );

        // Duplicate registration & normal login must NOT trigger admin notification
        const dupRegRes = await request('POST', '/api/auth/register', {
            name: 'Notify User', email: notifyRegEmail, password: custPwd
        });
        assert(dupRegRes.status === 400, 'Duplicate registration rejected with 400');
        const existingLoginRes = await request('POST', '/api/auth/login', {
            email: notifyRegEmail, password: custPwd
        });
        assert(existingLoginRes.status === 200, 'Existing user login succeeded without admin notification');
        await new Promise((r) => setTimeout(r, 100));
        assert(adminNotifyEmails.length === 1, 'Duplicate registration and login did NOT send extra admin notifications');

        NotificationService.setResendClientForTest(null);
        if (savedResendKeyReg !== undefined) process.env.RESEND_API_KEY = savedResendKeyReg; else delete process.env.RESEND_API_KEY;
        await request('DELETE', '/api/auth/account', { password: custPwd, qrAction: 'delete' }, {
            'Authorization': `Bearer ${notifyRegRes.body.data.token}`
        });

        // ── TEST 19: ORDER NOW, RAZORPAY CHECKOUT, SIGNATURE & WEBHOOK ─────
        console.log('--- Test 19: Order Now, Razorpay Checkout, Verification & Tracking ---');
        const OrderService = require('../services/OrderService');
        const savedRzpKeyId = process.env.RAZORPAY_KEY_ID;
        const savedRzpSecret = process.env.RAZORPAY_KEY_SECRET;
        const savedRzpWebhook = process.env.RAZORPAY_WEBHOOK_SECRET;
        process.env.RAZORPAY_KEY_ID = 'rzp_test_tagify_123';
        process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_abc';
        process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_wh_secret_xyz';

        let rzpCounter = 1;
        OrderService.setRazorpayFactoryForTest(() => ({
            orders: {
                create: async (opts) => ({
                    id: `order_rzp_test_${ts}_${rzpCounter++}`,
                    amount: opts.amount,
                    currency: opts.currency,
                    receipt: opts.receipt
                })
            }
        }));

        const catRes = await request('GET', '/api/orders/catalog');
        assert(catRes.status === 200 && catRes.body.data.packages.length === 2, 'Catalog returns Tagify QR Safety Stickers with 2 packages');
        const pkg10 = catRes.body.data.packages.find(p => p.quantity === 10);
        const pkg20 = catRes.body.data.packages.find(p => p.quantity === 20);
        assert(pkg10 && pkg10.price_paise === 12000 && pkg20 && pkg20.price_paise === 20000, 'Packages configured at ₹120 (10 pcs) and ₹200 (20 pcs)');

        // Backend preview price calculation
        const prev10 = await request('POST', '/api/orders/preview', { packageId: pkg10.id });
        const prev20 = await request('POST', '/api/orders/preview', { packageId: pkg20.id });
        assert(prev10.status === 200 && prev10.body.data.totalPaise === 12000, 'Backend preview calculates ₹120 for 10 pieces');
        assert(prev20.status === 200 && prev20.body.data.totalPaise === 20000, 'Backend preview calculates ₹200 for 20 pieces');

        // Indian mobile & PIN validation
        const badOrderRes = await request('POST', '/api/orders/checkout', {
            packageId: pkg10.id,
            fullName: 'Ayan Buyer',
            mobile: '12345',
            email: 'buyer@tagify.local',
            houseBuilding: 'Flat 1',
            streetArea: 'MG Road',
            city: 'Bengaluru',
            state: 'Karnataka',
            pinCode: '000000'
        });
        assert(badOrderRes.status === 400, 'Invalid Indian mobile / PIN rejected with 400');

        // Stub Resend to verify admin order notification behavior
        const orderSentEmails = [];
        const savedOrderResendKey = process.env.RESEND_API_KEY;
        process.env.RESEND_API_KEY = 're_test_order_notify';
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async (payload) => {
                    orderSentEmails.push(payload);
                    return { data: { id: `re_ord_${orderSentEmails.length}` }, error: null };
                }
            }
        }));

        // Valid guest checkout for 20 pieces (₹200)
        const checkoutRes = await request('POST', '/api/orders/checkout', {
            packageId: pkg20.id,
            fullName: 'Ayan Buyer',
            mobile: '9876543210',
            email: 'buyer@tagify.local',
            houseBuilding: 'Flat 101',
            streetArea: 'MG Road',
            landmark: 'Metro Gate 2',
            city: 'Bengaluru',
            state: 'Karnataka',
            pinCode: '560001'
        });
        assert(checkoutRes.status === 201 && checkoutRes.body.data.amountPaise === 20000, 'Checkout creates PENDING_PAYMENT order in MySQL and Razorpay order for ₹200');
        const ord = checkoutRes.body.data;

        // Invalid signature MUST be rejected
        const badSigRes = await request('POST', '/api/orders/verify-payment', {
            orderNumber: ord.orderNumber,
            razorpay_order_id: ord.razorpayOrderId,
            razorpay_payment_id: `pay_test_${ts}_1`,
            razorpay_signature: 'deadbeef0000'
        });
        assert(badSigRes.status === 400, 'Invalid Razorpay signature rejected with 400');
        await new Promise((r) => setTimeout(r, 80));
        const adminOrderAlertsBeforePay = orderSentEmails.filter(e => e.subject === 'New QR Sticker Order Received – Tagify');
        assert(adminOrderAlertsBeforePay.length === 0, 'Pending/abandoned checkout & bad signature send 0 admin order emails');

        // Valid HMAC-SHA256 signature succeeds
        const crypto = require('crypto');
        const rzpPayId = `pay_test_${ts}_1`;
        const validSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(`${ord.razorpayOrderId}|${rzpPayId}`).digest('hex');

        const verifyRes = await request('POST', '/api/orders/verify-payment', {
            orderNumber: ord.orderNumber,
            razorpay_order_id: ord.razorpayOrderId,
            razorpay_payment_id: rzpPayId,
            razorpay_signature: validSig
        });
        assert(verifyRes.status === 200 && verifyRes.body.data.paymentStatus === 'PAID', 'Valid Razorpay signature marks order as PAID');

        // Duplicate payment verification is idempotent
        const dupVerifyRes = await request('POST', '/api/orders/verify-payment', {
            orderNumber: ord.orderNumber,
            razorpay_order_id: ord.razorpayOrderId,
            razorpay_payment_id: rzpPayId,
            razorpay_signature: validSig
        });
        assert(dupVerifyRes.status === 200 && dupVerifyRes.body.data.paymentStatus === 'PAID', 'Duplicate verify-payment handled safely');

        // Duplicate Razorpay webhook is verified and handled idempotently
        const whPayload = JSON.stringify({
            event: 'payment.captured',
            payload: { payment: { entity: { id: rzpPayId, order_id: ord.razorpayOrderId, method: 'upi' } } }
        });
        const whSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(whPayload).digest('hex');
        const whRes = await request('POST', '/api/orders/webhook/razorpay', whPayload, { 'x-razorpay-signature': whSig });
        assert(whRes.status === 200 && whRes.body.data.alreadyProcessed === true, 'Duplicate Razorpay webhook handled idempotently');
        await new Promise((r) => setTimeout(r, 150));
        const adminOrderAlertsAfterPaid = orderSentEmails.filter(e => e.subject === 'New QR Sticker Order Received – Tagify');
        assert(
            adminOrderAlertsAfterPaid.length === 1 &&
            adminOrderAlertsAfterPaid[0].text.includes(ord.orderNumber) &&
            adminOrderAlertsAfterPaid[0].text.includes('Ayan Buyer') &&
            adminOrderAlertsAfterPaid[0].text.includes('9876543210') &&
            adminOrderAlertsAfterPaid[0].text.includes('20 Pieces') &&
            adminOrderAlertsAfterPaid[0].text.includes('₹200') &&
            adminOrderAlertsAfterPaid[0].text.includes('PAID') &&
            adminOrderAlertsAfterPaid[0].text.includes('/admin'),
            `Verified paid order sent exactly 1 admin order email even after duplicate verify & webhook (count=${adminOrderAlertsAfterPaid.length}, text=${adminOrderAlertsAfterPaid[0] ? adminOrderAlertsAfterPaid[0].text : 'none'})`
        );

        // Failed / cancelled payment test on second order
        const failOrdRes = await request('POST', '/api/orders/checkout', {
            packageId: pkg10.id,
            fullName: 'Cancel Buyer',
            mobile: '9876543211',
            email: 'cancel@tagify.local',
            houseBuilding: 'House 2',
            streetArea: 'Park St',
            city: 'Pune',
            state: 'Maharashtra',
            pinCode: '411001'
        });
        const failOrd = failOrdRes.body.data;
        const cancelRes = await request('POST', '/api/orders/payment-failed', {
            orderNumber: failOrd.orderNumber,
            razorpay_order_id: failOrd.razorpayOrderId,
            status: 'CANCELLED',
            reason: 'User closed checkout'
        });
        assert(cancelRes.status === 200 && cancelRes.body.data.status === 'CANCELLED', 'Cancelled payment updates order status cleanly');
        await new Promise((r) => setTimeout(r, 80));
        const adminOrderAlertsAfterCancel = orderSentEmails.filter(e => e.subject === 'New QR Sticker Order Received – Tagify');
        assert(adminOrderAlertsAfterCancel.length === 1, 'Cancelled/failed payment did NOT trigger admin order notification');

        // Verify paid order remains saved even if Resend email delivery fails
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async () => ({ data: null, error: { statusCode: 500, name: 'api_error', message: 'Simulated Resend outage' } })
            }
        }));
        const resilientCheckout = await request('POST', '/api/orders/checkout', {
            packageId: pkg10.id,
            fullName: 'Resilient Buyer',
            mobile: '9876543212',
            email: 'resilient@tagify.local',
            houseBuilding: 'House 9',
            streetArea: 'Residency Rd',
            city: 'Bengaluru',
            state: 'Karnataka',
            pinCode: '560025'
        });
        const resOrd = resilientCheckout.body.data;
        const resPayId = `pay_test_${ts}_resilient`;
        const resSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(`${resOrd.razorpayOrderId}|${resPayId}`).digest('hex');
        const resVerify = await request('POST', '/api/orders/verify-payment', {
            orderNumber: resOrd.orderNumber,
            razorpay_order_id: resOrd.razorpayOrderId,
            razorpay_payment_id: resPayId,
            razorpay_signature: resSig
        });
        await new Promise((r) => setTimeout(r, 120));
        assert(resVerify.status === 200 && resVerify.body.data.paymentStatus === 'PAID', 'Paid order stays saved as PAID even if admin/customer email fails');

        // Restore Resend capture stub for Test 20 (5-stage status & 3-email customer journey)
        process.env.RESEND_API_KEY = 're_test_order_notify';
        NotificationService.setResendClientForTest(() => ({
            emails: {
                send: async (payload) => {
                    orderSentEmails.push(payload);
                    return { data: { id: `re_ord_${orderSentEmails.length}` }, error: null };
                }
            }
        }));

        // Guest order tracking security: wrong contact MUST fail, right contact/secret MUST succeed
        const wrongTrack = await request('POST', '/api/orders/track', { orderNumber: ord.orderNumber, contact: 'wrong@tagify.local' });
        assert(wrongTrack.status === 404, 'Guest order tracking rejects unauthorized lookup with wrong contact');
        const okTrack = await request('POST', '/api/orders/track', { orderNumber: ord.orderNumber, contact: '9876543210' });
        assert(okTrack.status === 200 && okTrack.body.data.orderNumber === ord.orderNumber, 'Guest order tracking succeeds with matching mobile');

        // ── TEST 20: ADMIN ORDER MANAGEMENT & DYNAMIC PRICING SNAPSHOT ─────
        console.log('--- Test 20: Admin Order Management & Pricing Snapshot Preservation ---');
        const admOrdersRes = await request('GET', `/api/admin/orders?search=${encodeURIComponent(ord.orderNumber)}`, null, adminHeaders);
        assert(admOrdersRes.status === 200 && admOrdersRes.body.data.orders.length === 1, 'Admin can search orders by Order ID');
        const admOrderId = admOrdersRes.body.data.orders[0].id;

        // Invalid transition (PAID -> DELIVERED directly) MUST fail
        const badTrans = await request('PATCH', `/api/admin/orders/${admOrderId}/status`, { status: 'DELIVERED' }, adminHeaders);
        assert(badTrans.status === 400, 'Invalid order status transition rejected with 400');

        // Valid transitions: PAID -> CONFIRMED -> SHIPPED -> OUT_FOR_DELIVERY -> DELIVERED
        const isBuyerEmail = (e) => Array.isArray(e.to) ? e.to.includes('buyer@tagify.local') : e.to === 'buyer@tagify.local';
        const custEmailsBeforeConfirm = orderSentEmails.filter(isBuyerEmail).length;
        assert(custEmailsBeforeConfirm === 1, `Customer received exactly 1 Order Placed email (got ${custEmailsBeforeConfirm})`);

        // Removed statuses (PROCESSING / SHIPPING) MUST be rejected with 400
        const badProc = await request('PATCH', `/api/admin/orders/${admOrderId}/status`, { status: 'PROCESSING' }, adminHeaders);
        const badShipg = await request('PATCH', `/api/admin/orders/${admOrderId}/status`, { status: 'SHIPPING' }, adminHeaders);
        assert(badProc.status === 400 && badShipg.status === 400, 'Removed statuses PROCESSING and SHIPPING rejected with 400');

        await request('PATCH', `/api/admin/orders/${admOrderId}/status`, { status: 'CONFIRMED' }, adminHeaders);
        await new Promise((r) => setTimeout(r, 80));
        const custEmailsAfterConfirmed = orderSentEmails.filter(isBuyerEmail).length;
        assert(custEmailsAfterConfirmed === 1, 'CONFIRMED transition sends 0 customer emails');

        const shipRes = await request('PATCH', `/api/admin/orders/${admOrderId}/status`, {
            status: 'SHIPPED',
            courierName: 'BlueDart',
            trackingNumber: 'BD99887766'
        }, adminHeaders);
        await new Promise((r) => setTimeout(r, 100));
        const custEmailsAfterShipped = orderSentEmails.filter(isBuyerEmail);
        assert(
            shipRes.status === 200 &&
            shipRes.body.data.status === 'SHIPPED' &&
            shipRes.body.data.shipment.tracking_number === 'BD99887766' &&
            custEmailsAfterShipped.length === 2 &&
            custEmailsAfterShipped[1].subject === 'Your Tagify Order Has Been Shipped!',
            'Admin updates order to SHIPPED and sends 1 Shipped email'
        );

        await request('PATCH', `/api/admin/orders/${admOrderId}/status`, { status: 'OUT_FOR_DELIVERY' }, adminHeaders);
        await new Promise((r) => setTimeout(r, 80));
        assert(orderSentEmails.filter(isBuyerEmail).length === 2, 'OUT_FOR_DELIVERY transition sends 0 customer emails');

        const delivRes = await request('PATCH', `/api/admin/orders/${admOrderId}/status`, {
            status: 'DELIVERED'
        }, adminHeaders);
        await new Promise((r) => setTimeout(r, 100));
        const custEmailsAfterDelivered = orderSentEmails.filter(isBuyerEmail);
        assert(
            delivRes.status === 200 &&
            delivRes.body.data.status === 'DELIVERED' &&
            custEmailsAfterDelivered.length === 3 &&
            custEmailsAfterDelivered[2].subject === 'Your Tagify Order Has Been Delivered!',
            'Admin updates order to DELIVERED and sends 1 Delivered email (total 3 customer emails)'
        );

        NotificationService.setResendClientForTest(null);
        if (savedOrderResendKey !== undefined) process.env.RESEND_API_KEY = savedOrderResendKey; else delete process.env.RESEND_API_KEY;

        // Admin updates package price; existing order total snapshot MUST remain ₹200 (20000 paise)
        await request('PUT', `/api/admin/packages/${pkg20.id}`, {
            name: pkg20.name,
            price_paise: 25000,
            is_active: true,
            badge_text: pkg20.badge_text || ''
        }, adminHeaders);
        const trackAfterPriceChange = await request('POST', '/api/orders/track', { orderNumber: ord.orderNumber, trackingSecret: ord.trackingSecret });
        const trackedStages = (trackAfterPriceChange.body.data.statusHistory || []).map(h => h.status);
        assert(
            trackAfterPriceChange.status === 200 &&
            trackAfterPriceChange.body.data.totalPaise === 20000 &&
            ['PAID', 'CONFIRMED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'].every(s => trackedStages.includes(s)),
            'Historical order price snapshot & 5-stage statusHistory preserved on tracking endpoint'
        );

        // Restore original ₹200 package price and cleanup test orders
        await request('PUT', `/api/admin/packages/${pkg20.id}`, {
            name: pkg20.name,
            price_paise: 20000,
            is_active: true,
            badge_text: pkg20.badge_text || ''
        }, adminHeaders);
        await pool.query('DELETE FROM orders WHERE order_number IN (?, ?, ?)', [ord.orderNumber, failOrd.orderNumber, resOrd.orderNumber]);
        OrderService.setRazorpayFactoryForTest(null);
        if (savedRzpKeyId !== undefined) process.env.RAZORPAY_KEY_ID = savedRzpKeyId; else delete process.env.RAZORPAY_KEY_ID;
        if (savedRzpSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = savedRzpSecret; else delete process.env.RAZORPAY_KEY_SECRET;
        if (savedRzpWebhook !== undefined) process.env.RAZORPAY_WEBHOOK_SECRET = savedRzpWebhook; else delete process.env.RAZORPAY_WEBHOOK_SECRET;

        // ── TEST 15: PASSWORD RESET FLOW ───────────────────────────────────
        console.log('--- Test 15: Customer Forgot & Reset Password Flow ---');
        const forgotRes = await request('POST', '/api/auth/forgot-password', { email: cust1Email });
        assert(forgotRes.status === 200, 'Forgot password returned 200 OK');

        const [accRows] = await pool.query('SELECT reset_token FROM accounts WHERE email = ?', [cust1Email]);
        assert(accRows[0] && accRows[0].reset_token, 'Reset token saved in database');

        const newPwd = 'NewSecurePass456!';
        const resetRes = await request('POST', '/api/auth/reset-password', {
            token: accRows[0].reset_token,
            password: newPwd
        });
        assert(resetRes.status === 200, 'Password reset succeeded with 200 OK');

        const newLogin = await request('POST', '/api/auth/login', {
            email: cust1Email,
            password: newPwd
        });
        assert(newLogin.status === 200, 'Login succeeds with new password');
        const cust1FreshHeaders = { 'Authorization': `Bearer ${newLogin.body.data.token}` };

        // Admin Customers Endpoint check
        const adminCustRes = await request('GET', `/api/admin/customers?search=${encodeURIComponent(cust1Email)}`, null, adminHeaders);
        assert(adminCustRes.status === 200, 'Admin customers endpoint returned 200 OK');
        assert(adminCustRes.body.data.customers.length === 1, 'Admin sees registered customer');

        // ── TEST 16: ACCOUNT DELETION WITH TRANSFER-TO-GUEST POLICY ────────
        console.log('--- Test 16: Account Deletion & Transfer-to-Guest Policy ---');
        const delAccRes = await request('DELETE', '/api/auth/account', {
            password: newPwd,
            qrAction: 'transfer_to_guest'
        }, cust1FreshHeaders);
        assert(delAccRes.status === 200, `Customer 1 account deleted with transfer_to_guest policy (got ${delAccRes.status}: ${JSON.stringify(delAccRes.body)})`);

        // Public QR scan MUST still work as guest QR!
        const preservedScan = await request('GET', `/api/u/${guestQr.token}`);
        assert(preservedScan.status === 200 && preservedScan.body.data.status === 'active', 'Transferred guest QR remains active after account deletion');

        // Clean up remaining test accounts/QRs
        await request('DELETE', `/api/auth/account`, { password: custPwd, qrAction: 'delete' }, cust2Headers);
        await pool.query('DELETE FROM users WHERE email IN (?, ?)', [quotaEmail, otherGuestEmail]);
        await pool.query('DELETE FROM users WHERE token IN (?, ?)', [guestQr.token, custQr.token]);
        await pool.query('DELETE FROM guest_verifications WHERE email IN (?, ?, ?, ?)', [guestMainEmail, guestClaimEmail, quotaEmail, otherGuestEmail]);
        console.log('');

        console.log('====================================================');
        console.log('🎉 ALL 20 END-TO-END VERIFICATION TESTS PASSED 100%!');
        console.log('====================================================\n');
        process.exit(0);

    } catch (err) {
        console.error('\n❌ Test Suite Failed with Error:', err.message);
        console.error(err.stack);
        process.exit(1);
    } finally {
        if (server) server.close();
    }
}

runTests();
