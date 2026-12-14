const os = require('os');

/**
 * Automatically detects the machine's active local LAN IPv4 address (e.g. 192.168.x.x or 10.x.x.x)
 * Prevents ERR_CONNECTION_REFUSED when router DHCP assigns a new IP address.
 */
function getLocalNetworkIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return '127.0.0.1';
}

function resolveBaseUrl() {
    const port = process.env.PORT || 3000;
    const activeIp = getLocalNetworkIp();

    if (process.env.BASE_URL) {
        try {
            const url = new URL(process.env.BASE_URL);
            // If in development or points to old local IP, update with current active IP
            if (process.env.NODE_ENV !== 'production' && (url.hostname.startsWith('192.168.') || url.hostname.startsWith('10.') || url.hostname.startsWith('172.'))) {
                return `${url.protocol}//${activeIp}:${url.port || port}`;
            }
            return process.env.BASE_URL.replace(/\/$/, '');
        } catch (e) {
            return `http://${activeIp}:${port}`;
        }
    }

    return `http://${activeIp}:${port}`;
}

module.exports = {
    getLocalNetworkIp,
    resolveBaseUrl
};
