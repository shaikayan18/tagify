require('dotenv').config();
const app = require('./app');
const { initDB } = require('./db/db');
const logger = require('./utils/logger');
const { getLocalNetworkIp, resolveBaseUrl } = require('./utils/network');

const PORT = process.env.PORT || 3000;

async function start() {
    try {
        await initDB();
        const localIp = getLocalNetworkIp();
        const baseUrl = resolveBaseUrl();

        app.listen(PORT, '0.0.0.0', () => {
            console.log('\n======================================================');
            console.log(`🚀 Tagify Emergency Platform running on port ${PORT}`);
            console.log(`💻 Local access (this PC):   http://localhost:${PORT}`);
            console.log(`📱 Mobile/Network access:    http://${localIp}:${PORT}`);
            console.log(`🌐 Base URL for QR codes:    ${baseUrl}`);
            console.log('======================================================\n');
        });
    } catch (err) {
        logger.error({ err }, 'CRITICAL: Server failed to start');
        process.exit(1);
    }
}

start();
