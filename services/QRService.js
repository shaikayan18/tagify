const QRCode = require('qrcode');

/**
 * QR code generation service.
 * Encapsulates QR generation logic — easy to swap library later.
 */

async function generate(token) {
    const scanUrl = `${process.env.BASE_URL}/u/${token}`;
    const qrCodeDataUrl = await QRCode.toDataURL(scanUrl, {
        errorCorrectionLevel: 'H',
        margin: 2,
        width: 300,
    });
    return { scanUrl, qrCodeDataUrl };
}

module.exports = { generate };
