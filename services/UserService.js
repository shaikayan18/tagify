const { nanoid } = require('nanoid');
const UserRepository = require('../repositories/UserRepository');
const QRService = require('./QRService');

// Safe phone field lookup — no dynamic SQL column names
const PHONE_FIELDS = { '1': 'phone1', '2': 'phone2', '3': 'phone3' };

/**
 * Business logic for QR tag operations.
 */

async function register(data, ownerId) {
    const token = nanoid(32);
    await UserRepository.create({ ...data, token, owner_id: ownerId });
    const { scanUrl, qrCodeDataUrl } = await QRService.generate(token);
    return { token, qrCode: qrCodeDataUrl, url: scanUrl };
}

async function getPublicProfile(token) {
    console.log(`[UserService] DB Lookup for token: "${token}" (len: ${token ? token.length : 0})`);
    if (token) console.log(`[UserService] Token Hex: ${Buffer.from(token).toString('hex')}`);

    const user = await UserRepository.findByToken(token);

    if (!user) {
        console.log(`[UserService] No user found in DB for token: ${token}`);
        return null;
    }

    console.log(`[UserService] User found: ${user.name}`);
    // Never expose phone numbers — return boolean flags only
    return {
        name: user.name,
        vehicle_number: user.vehicle_number,
        has_contact_2: !!user.phone2,
        has_contact_3: !!user.phone3,
    };
}

async function getPhoneForCall(token, index) {
    const phoneField = PHONE_FIELDS[String(index)];
    if (!phoneField) throw Object.assign(new Error('Invalid contact index'), { status: 400 });

    const user = await UserRepository.findByToken(token);
    if (!user || !user[phoneField]) {
        throw Object.assign(new Error('Contact not found'), { status: 404 });
    }
    return user[phoneField];
}

async function getMyQRs(ownerId) {
    return UserRepository.findByOwner(ownerId);
}

async function deleteQR(token, ownerId) {
    const affected = await UserRepository.deleteByTokenAndOwner(token, ownerId);
    if (affected === 0) {
        throw Object.assign(new Error('QR Code not found or unauthorized'), { status: 404 });
    }
}

module.exports = { register, getPublicProfile, getPhoneForCall, getMyQRs, deleteQR };
