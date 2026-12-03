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
        // ── TEST 1: LOGIN-FREE QR GENERATION ───────────────────────────────
        console.log('--- Test 1: Customer Login-Free QR Generation ---');
        const regPayload = {
            name: 'Rohan Sharma',
            vehicle_number: 'DL 01 AB 9999',
            label: 'Front Windshield Sticker',
            phone1: '+919876543210',
            phone2: '+919876543211',
            phone3: '+919876543212',
            email: 'rohan.test@tagify.local',
            notify_on_scan: true
        };

        const regRes = await request('POST', '/api/register', regPayload);
        assert(regRes.status === 201, 'Status is 201 Created');
        assert(regRes.body.success === true, 'Success flag is true');
        const tag = regRes.body.data;
        assert(tag.token && tag.token.length > 10, 'Generated unique public token');
        assert(tag.manageToken && tag.manageToken.length === 64, 'Generated 64-char crypto management token');
        assert(tag.recoveryCode && tag.recoveryCode.startsWith('TAG-'), 'Generated formatted recovery code');
        assert(tag.publicUrl.includes(tag.token), 'Public URL contains public token');
        assert(tag.manageUrl.includes(tag.manageToken), 'Private management URL contains secret management token');
        assert(tag.qrCode.startsWith('data:image/png;base64,'), 'Generated QR Code PNG Data URL');
        assert(tag.qrSvg.includes('<svg'), 'Generated QR Code Vector SVG');

        // Verify database: ONLY HASH is stored, raw management token is NOT in database
        const [dbRows] = await pool.query('SELECT * FROM users WHERE token = ?', [tag.token]);
        assert(dbRows.length === 1, 'Profile saved in MySQL');
        assert(dbRows[0].manage_token_hash && dbRows[0].manage_token_hash !== tag.manageToken, 'Management token hash stored in DB, NOT raw token');
        assert(dbRows[0].recovery_code_hash, 'Recovery code hash stored in DB');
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

        // ── TEST 3: PRIVATE MANAGEMENT AUTHENTICATION ──────────────────────
        console.log('--- Test 3: Private QR Management via Secret Token ---');
        const manageRes = await request('GET', `/api/manage/${tag.manageToken}`);
        assert(manageRes.status === 200, 'Private management returned 200 OK');
        const privateProfile = manageRes.body.data;
        assert(privateProfile.name === 'Rohan Sharma', 'Owner can view saved name');
        assert(privateProfile.phone1 === '+919876543210', 'Owner can view primary contact');
        assert(privateProfile.phone2 === '+919876543211', 'Owner can view backup 1');
        assert(privateProfile.email === 'rohan.test@tagify.local', 'Owner can view email');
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
            email: 'rohan.updated@tagify.local',
            notify_on_scan: false
        };
        const updateRes = await request('PUT', `/api/manage/${tag.manageToken}`, updatePayload);
        assert(updateRes.status === 200, 'Update returned 200 OK');

        // Verify update persisted
        const updatedManage = await request('GET', `/api/manage/${tag.manageToken}`);
        assert(updatedManage.body.data.name === 'Rohan Sharma (Updated)', 'Name updated');
        assert(updatedManage.body.data.vehicle_number === 'DL 01 AB 7777', 'Vehicle number updated');
        assert(updatedManage.body.data.phone1 === '+919999988888', 'Phone 1 updated');
        assert(updatedManage.body.data.notify_on_scan === false, 'Notification preference updated');
        assert(updatedManage.body.data.token === tag.token, 'Original public QR token preserved across updates');
        console.log('');

        // ── TEST 5: QR STATUS MANAGEMENT (DEACTIVATE / REACTIVATE) ─────────
        console.log('--- Test 5: QR Status Management (Deactivate & Activate) ---');
        // Deactivate
        const deactRes = await request('PATCH', `/api/manage/${tag.manageToken}/status`, { status: 'inactive' });
        assert(deactRes.status === 200, 'Deactivation returned 200 OK');

        // Verify public scan shows inactive message and blocks emergency calls
        const inactiveScan = await request('GET', `/api/u/${tag.token}`);
        assert(inactiveScan.status === 200, 'Inactive scan returns 200');
        assert(inactiveScan.body.data.status === 'inactive', 'Public profile reports inactive status');
        assert(inactiveScan.body.data.has_contact_2 === undefined, 'Emergency contact flags hidden when inactive');

        // Call proxy must fail when inactive
        const blockedCall = await request('GET', `/api/call/${tag.token}/1`);
        assert(blockedCall.status === 404, 'Call proxy blocks calls for inactive QR code');

        // Reactivate
        const reactRes = await request('PATCH', `/api/manage/${tag.manageToken}/status`, { status: 'active' });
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
        const regenRes = await request('POST', `/api/manage/${oldManageToken}/regenerate`);
        assert(regenRes.status === 200, 'Regeneration returned 200 OK');
        const newManageToken = regenRes.body.data.manageToken;
        assert(newManageToken !== oldManageToken, 'New token differs from old token');

        // Old token MUST fail now
        const oldAttempt = await request('GET', `/api/manage/${oldManageToken}`);
        assert(oldAttempt.status === 404, 'Old management token is immediately invalidated');

        // New token succeeds
        const newAttempt = await request('GET', `/api/manage/${newManageToken}`);
        assert(newAttempt.status === 200, 'New management token works cleanly');
        console.log('');

        // ── TEST 8: OFFLINE RECOVERY CODE & EMAIL RECOVERY ─────────────────
        console.log('--- Test 8: Recovery System (Code & Email) ---');
        // Test email recovery first
        const emailRecoverRes = await request('POST', '/api/recover/email', {
            email: 'rohan.updated@tagify.local'
        });
        assert(emailRecoverRes.status === 200, 'Email recovery endpoint returned 200 OK');

        // Test recovery code after email so its token is the active one
        const codeRecoverRes = await request('POST', '/api/recover/code', {
            recovery_code: tag.recoveryCode
        });
        assert(codeRecoverRes.status === 200, 'Offline code recovery 200 OK');
        const recoveredManageToken = codeRecoverRes.body.data.manageToken;
        assert(recoveredManageToken, 'Received new management token via recovery code');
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
        const deleteRes = await request('DELETE', `/api/manage/${recoveredManageToken}`);
        assert(deleteRes.status === 200, 'Profile deletion returned 200 OK');

        // Public scan MUST now return 404
        const deletedScan = await request('GET', `/api/u/${tag.token}`);
        assert(deletedScan.status === 404, 'Public scan of deleted profile returns 404 Not Found');

        // Private manage MUST now return 404
        const deletedManage = await request('GET', `/api/manage/${recoveredManageToken}`);
        assert(deletedManage.status === 404, 'Private management link returns 404 after deletion');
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

        // Contact Us: Honest failure when SMTP is not configured
        const savedHost = process.env.SMTP_HOST;
        delete process.env.SMTP_HOST;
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

        // ── TEST 14: GUEST-TO-ACCOUNT QR CLAIMING & ANTI-THEFT ─────────────
        console.log('--- Test 14: Guest-to-Account QR Claiming & Anti-Theft ---');
        // Generate a guest QR first (no auth headers)
        const guestQrRes = await request('POST', '/api/register', {
            name: 'Guest Tag To Claim',
            vehicle_number: 'MH12ZZ8888',
            phone1: '+919811122222'
        });
        assert(guestQrRes.status === 201, 'Guest QR created');
        const guestQr = guestQrRes.body.data;

        // Customer 1 claims guest QR via management URL
        const claimRes = await request('POST', '/api/dashboard/claim', {
            credential: guestQr.manageUrl
        }, cust1Headers);
        assert(claimRes.status === 200, 'Customer 1 claimed guest QR via management URL');
        assert(claimRes.body.data.qr.token === guestQr.token, 'Original public QR token preserved after claim');

        // Customer 2 tries to steal the already-claimed QR using its recovery code -> MUST fail!
        const stealRes = await request('POST', '/api/dashboard/claim', {
            credential: guestQr.recoveryCode
        }, cust2Headers);
        assert(stealRes.status === 400, 'Unauthorized claim of already-owned QR rejected with 400');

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
        await request('DELETE', `/api/manage/${guestQr.manageToken}`);
        await request('DELETE', `/api/manage/${custQr.manageToken}`);
        console.log('');

        console.log('====================================================');
        console.log('🎉 ALL 16 END-TO-END VERIFICATION TESTS PASSED 100%!');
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
