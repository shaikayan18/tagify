const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const AccountRepository = require('../repositories/AccountRepository');

const BCRYPT_ROUNDS = 12;
// Dummy hash for timing-safe login (prevents user enumeration via response time)
const DUMMY_HASH = '$2a$12$invalidhashfortimingprotection000000000000000000000000';

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET environment variable is not set');
    return secret;
}

/**
 * Business logic for authentication.
 */

async function register({ email, password, name }) {
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    try {
        await AccountRepository.create({ email, hashedPassword, name });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            throw Object.assign(new Error('Email already registered'), { status: 400 });
        }
        throw err;
    }
}

async function login({ email, password }) {
    const user = await AccountRepository.findByEmail(email);

    // Always run bcrypt to prevent timing attacks
    const hash = user ? user.password : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hash);

    if (!user || !isMatch) {
        throw Object.assign(new Error('Invalid email or password'), { status: 401 });
    }

    const token = jwt.sign({ id: user.id }, getJwtSecret(), { expiresIn: '24h' });
    return { token, user: { id: user.id, email: user.email, name: user.name } };
}

async function getMe(userId) {
    const user = await AccountRepository.findById(userId);
    if (!user) throw Object.assign(new Error('User not found'), { status: 404 });
    return user;
}

function verifyToken(token) {
    return jwt.verify(token, getJwtSecret());
}

module.exports = { register, login, getMe, verifyToken };
