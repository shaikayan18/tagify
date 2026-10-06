require('dotenv').config();
const app = require('./app');
const { initDB } = require('./db/db');
const logger = require('./utils/logger');

const PORT = process.env.PORT || 3000;

async function start() {
    try {
        await initDB();
        app.listen(PORT, '0.0.0.0', () => {
            logger.info(`🚀 Server running on port ${PORT}`);
            logger.info(`Network: ${process.env.BASE_URL}`);
        });
    } catch (err) {
        logger.error({ err }, 'CRITICAL: Server failed to start');
        process.exit(1);
    }
}

start();
