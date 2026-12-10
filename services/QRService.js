const QRCode = require('qrcode');
const { PNG } = require('pngjs');
const { resolveBaseUrl } = require('../utils/network');

/**
 * QR Code Generation Service with Tagify Branded Logo Integration.
 * Generates PNG (Standard & High-Res) and Vector SVG outputs.
 * Uses Error Correction Level 'H' (30% recovery) so the centered logo
 * never impedes smartphone camera scannability.
 */

function getScanUrl(token) {
    const baseUrl = resolveBaseUrl();
    return `${baseUrl.replace(/\/$/, '')}/u/${token}`;
}

/**
 * Embeds the official Tagify branded logo directly into the PNG pixel buffer.
 */
function compositeLogoOnPng(png) {
    const width = png.width;
    const height = png.height;
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);

    // Box size: 23% of QR code width (optimal for Level H error correction)
    const boxSize = Math.floor(width * 0.23);
    const halfBox = Math.floor(boxSize / 2);
    const logoSize = Math.floor(boxSize * 0.82);
    const halfLogo = Math.floor(logoSize / 2);

    function setPixel(x, y, r, g, b, a = 255) {
        if (x < 0 || x >= width || y < 0 || y >= height) return;
        const idx = (width * y + x) << 2;
        png.data[idx] = r;
        png.data[idx + 1] = g;
        png.data[idx + 2] = b;
        png.data[idx + 3] = a;
    }

    // 1. Crisp white background square with soft rounded corners
    const boxRadius = Math.floor(boxSize * 0.18);
    for (let dy = -halfBox; dy <= halfBox; dy++) {
        for (let dx = -halfBox; dx <= halfBox; dx++) {
            const cornerX = Math.abs(dx) - (halfBox - boxRadius);
            const cornerY = Math.abs(dy) - (halfBox - boxRadius);
            if (cornerX > 0 && cornerY > 0 && (cornerX * cornerX + cornerY * cornerY) > boxRadius * boxRadius) {
                continue;
            }
            setPixel(cx + dx, cy + dy, 255, 255, 255);
        }
    }

    // 2. Tagify indigo-to-blue rounded gradient badge
    const badgeRadius = Math.floor(logoSize * 0.22);
    for (let dy = -halfLogo; dy <= halfLogo; dy++) {
        for (let dx = -halfLogo; dx <= halfLogo; dx++) {
            const cornerX = Math.abs(dx) - (halfLogo - badgeRadius);
            const cornerY = Math.abs(dy) - (halfLogo - badgeRadius);
            if (cornerX > 0 && cornerY > 0 && (cornerX * cornerX + cornerY * cornerY) > badgeRadius * badgeRadius) {
                continue;
            }
            // Linear gradient: #3b82f6 -> #6366f1
            const t = (dx + halfLogo + dy + halfLogo) / (logoSize * 2);
            const r = Math.round(59 + (99 - 59) * t);
            const g = Math.round(130 + (102 - 130) * t);
            const b = Math.round(246 + (241 - 246) * t);
            setPixel(cx + dx, cy + dy, r, g, b);
        }
    }

    // 3. Official Tagify white geometric emblem (3 corner squares + pulse dot)
    const s = logoSize / 24;
    function fillRelRect(rx, ry, rw, rh) {
        const x1 = Math.round(cx - halfLogo + rx * s);
        const y1 = Math.round(cy - halfLogo + ry * s);
        const x2 = Math.round(x1 + rw * s);
        const y2 = Math.round(y1 + rh * s);
        for (let y = y1; y <= y2; y++) {
            for (let x = x1; x <= x2; x++) {
                setPixel(x, y, 255, 255, 255);
            }
        }
    }

    fillRelRect(4, 4, 5, 5);
    fillRelRect(15, 4, 5, 5);
    fillRelRect(4, 15, 5, 5);
    fillRelRect(15, 15, 4, 4);
}

/**
 * Embeds the official Tagify logo into the SVG vector string.
 */
function embedLogoInSvg(svgString) {
    const match = svgString.match(/viewBox="0 0 (\d+) (\d+)"/);
    if (!match) return svgString;

    const size = parseInt(match[1], 10);
    const center = size / 2;
    const boxSize = size * 0.23;
    const halfBox = boxSize / 2;
    const boxX = (center - halfBox).toFixed(2);
    const boxY = (center - halfBox).toFixed(2);

    const logoSize = boxSize * 0.82;
    const halfLogo = logoSize / 2;
    const logoX = (center - halfLogo).toFixed(2);
    const logoY = (center - halfLogo).toFixed(2);

    const logoElements = `
  <defs>
    <linearGradient id="tagifyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <!-- White boundary margin -->
  <rect x="${boxX}" y="${boxY}" width="${boxSize.toFixed(2)}" height="${boxSize.toFixed(2)}" rx="${(boxSize * 0.18).toFixed(2)}" fill="#ffffff"/>
  <!-- Tagify rounded brand icon -->
  <rect x="${logoX}" y="${logoY}" width="${logoSize.toFixed(2)}" height="${logoSize.toFixed(2)}" rx="${(logoSize * 0.22).toFixed(2)}" fill="url(#tagifyGrad)"/>
  <!-- Inner geometric emblem -->
  <g fill="#ffffff" transform="translate(${logoX}, ${logoY}) scale(${(logoSize / 24).toFixed(3)})">
    <rect x="4" y="4" width="5" height="5" rx="0.8"/>
    <rect x="15" y="4" width="5" height="5" rx="0.8"/>
    <rect x="4" y="15" width="5" height="5" rx="0.8"/>
    <rect x="15" y="15" width="4" height="4" rx="0.8"/>
  </g>
</svg>`;

    return svgString.replace('</svg>', logoElements);
}

/**
 * Generate standard PNG data URL and SVG with embedded Tagify logo.
 */
async function generate(token) {
    const scanUrl = getScanUrl(token);

    // 1. Generate PNG buffer and composite logo
    const pngBuffer = await QRCode.toBuffer(scanUrl, {
        errorCorrectionLevel: 'H',
        margin: 2,
        width: 380,
        color: {
            dark: '#0a0f1d',
            light: '#ffffff',
        },
    });

    const png = PNG.sync.read(pngBuffer);
    compositeLogoOnPng(png);
    const brandedPngBuffer = PNG.sync.write(png);
    const qrCodeDataUrl = `data:image/png;base64,${brandedPngBuffer.toString('base64')}`;

    // 2. Generate SVG with embedded logo
    const rawSvg = await QRCode.toString(scanUrl, {
        type: 'svg',
        errorCorrectionLevel: 'H',
        margin: 2,
        color: {
            dark: '#0a0f1d',
            light: '#ffffff',
        },
    });
    const qrSvg = embedLogoInSvg(rawSvg);

    return { scanUrl, qrCodeDataUrl, qrSvg };
}

/**
 * Generate binary PNG buffer (Standard or High-Res) with embedded logo.
 */
async function generatePngBuffer(token, width = 600) {
    const scanUrl = getScanUrl(token);
    const rawBuffer = await QRCode.toBuffer(scanUrl, {
        errorCorrectionLevel: 'H',
        margin: 2,
        width,
        color: {
            dark: '#0a0f1d',
            light: '#ffffff',
        },
    });

    const png = PNG.sync.read(rawBuffer);
    compositeLogoOnPng(png);
    return PNG.sync.write(png);
}

/**
 * Generate SVG vector string with embedded logo.
 */
async function generateSvgString(token) {
    const scanUrl = getScanUrl(token);
    const rawSvg = await QRCode.toString(scanUrl, {
        type: 'svg',
        errorCorrectionLevel: 'H',
        margin: 2,
        color: {
            dark: '#0a0f1d',
            light: '#ffffff',
        },
    });
    return embedLogoInSvg(rawSvg);
}

/**
 * Generate SVG vector string with embedded logo for an arbitrary URL (e.g. hero/demo).
 */
async function generateCustomSvg(targetUrl) {
    const rawSvg = await QRCode.toString(targetUrl, {
        type: 'svg',
        errorCorrectionLevel: 'H',
        margin: 2,
        color: {
            dark: '#101828',
            light: '#ffffff',
        },
    });
    return embedLogoInSvg(rawSvg);
}

module.exports = {
    generate,
    generatePngBuffer,
    generateSvgString,
    generateCustomSvg,
    getScanUrl
};
