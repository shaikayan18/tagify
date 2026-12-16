const AnalyticsRepository = require('../repositories/AnalyticsRepository');

/**
 * Service for lightweight, privacy-first scan analytics.
 * Does not track IP addresses, precise coordinates, or invasive fingerprinting.
 */

function detectDevice(userAgent) {
    if (!userAgent) return 'Desktop';
    const ua = userAgent.toLowerCase();

    if (/bot|crawler|spider|crawling/i.test(ua)) {
        return 'Bot';
    }
    if (/tablet|ipad|playbook|silk/i.test(ua)) {
        return 'Tablet';
    }
    if (/mobile|iphone|android|touch|webos|blackberry|iemobile|opera mini/i.test(ua)) {
        return 'Mobile';
    }
    return 'Desktop';
}

async function recordScan(qrId, token, req) {
    try {
        const userAgent = req.headers['user-agent'] || '';
        const deviceCategory = detectDevice(userAgent);

        await AnalyticsRepository.recordScan({
            qr_id: qrId,
            token,
            device_category: deviceCategory,
            user_agent: userAgent
        });
    } catch (err) {
        console.error('[Analytics] Failed to record scan:', err.message);
    }
}

async function getStatsForQr(qrId) {
    return AnalyticsRepository.getStatsByQrId(qrId);
}

async function getGlobalStats() {
    return AnalyticsRepository.getGlobalStats();
}

module.exports = {
    detectDevice,
    recordScan,
    getStatsForQr,
    getGlobalStats
};
