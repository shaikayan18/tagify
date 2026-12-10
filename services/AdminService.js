const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db/db');
const UserRepository = require('../repositories/UserRepository');
const AccountRepository = require('../repositories/AccountRepository');
const ReportRepository = require('../repositories/ReportRepository');
const AnalyticsRepository = require('../repositories/AnalyticsRepository');
const LogRepository = require('../repositories/LogRepository');

function getJwtSecret() {
    return process.env.JWT_SECRET || 'fallback-super-secret-admin-jwt-key-tagify';
}

/**
 * Administrator Service.
 * Only administrators have credentials and access to this functionality.
 * Regular customers NEVER have accounts or access to this.
 */

async function login(username, password) {
    const [rows] = await db.pool.query(
        `SELECT id, username, password, role FROM admins WHERE username = ?`,
        [username.trim()]
    );

    const admin = rows[0];
    const isMatch = admin ? await bcrypt.compare(password, admin.password) : false;

    if (!admin || !isMatch) {
        throw Object.assign(new Error('Invalid administrator credentials'), { status: 401 });
    }

    const token = jwt.sign(
        { id: admin.id, username: admin.username, role: admin.role, isAdmin: true },
        getJwtSecret(),
        { expiresIn: '12h' }
    );

    return {
        token,
        admin: {
            id: admin.id,
            username: admin.username,
            role: admin.role
        }
    };
}

async function getDashboardStats() {
    const [totalTags] = await db.pool.query(`SELECT COUNT(*) AS total FROM users`);
    const [activeTags] = await db.pool.query(`SELECT COUNT(*) AS total FROM users WHERE status = 'active'`);
    const [inactiveTags] = await db.pool.query(`SELECT COUNT(*) AS total FROM users WHERE status = 'inactive'`);
    const [deletedTags] = await db.pool.query(`SELECT COUNT(*) AS total FROM users WHERE status = 'deleted'`);
    const [totalReports] = await db.pool.query(`SELECT COUNT(*) AS total FROM reports WHERE status = 'pending'`);
    const [totalCustomers] = await db.pool.query(`SELECT COUNT(*) AS total FROM accounts`);
    const analytics = await AnalyticsRepository.getGlobalStats();

    return {
        tags: {
            total: totalTags[0].total,
            active: activeTags[0].total,
            inactive: inactiveTags[0].total,
            deleted: deletedTags[0].total,
        },
        customers: {
            total: totalCustomers[0].total
        },
        scans: {
            total: analytics.total_scans,
            today: analytics.today_scans,
            device_breakdown: analytics.device_breakdown,
        },
        pending_reports: totalReports[0].total
    };
}

async function getCustomers({ page = 1, limit = 20, search }) {
    const offset = (Number(page) - 1) * Number(limit);
    const customers = await AccountRepository.findAll({ limit: Number(limit), offset, search });
    const total = await AccountRepository.countAll({ search });

    return {
        customers,
        pagination: {
            page: Number(page),
            limit: Number(limit),
            total,
            pages: Math.ceil(total / Number(limit))
        }
    };
}

async function getProfiles({ page = 1, limit = 20, status, search }) {
    const offset = (Number(page) - 1) * Number(limit);
    const profiles = await UserRepository.findAll({ limit: Number(limit), offset, status, search });
    const total = await UserRepository.countAll({ status, search });

    return {
        profiles,
        pagination: {
            page: Number(page),
            limit: Number(limit),
            total,
            pages: Math.ceil(total / Number(limit))
        }
    };
}

async function setProfileStatus(id, status) {
    if (!['active', 'inactive', 'deleted'].includes(status)) {
        throw Object.assign(new Error('Invalid status'), { status: 400 });
    }
    const affected = await UserRepository.adminUpdateStatus(id, status);
    if (affected === 0) {
        throw Object.assign(new Error('Profile not found'), { status: 404 });
    }
    await LogRepository.log({
        level: 'info',
        message: `Admin changed profile #${id} status to ${status}`
    });
    return { message: `Profile #${id} status changed to ${status}` };
}

async function getReports({ status, page = 1, limit = 20 }) {
    const offset = (Number(page) - 1) * Number(limit);
    const reports = await ReportRepository.findAll({ status, limit: Number(limit), offset });
    const total = await ReportRepository.countAll({ status });

    return {
        reports,
        pagination: {
            page: Number(page),
            limit: Number(limit),
            total,
            pages: Math.ceil(total / Number(limit))
        }
    };
}

async function updateReport(id, status) {
    if (!['pending', 'reviewed', 'dismissed', 'actioned'].includes(status)) {
        throw Object.assign(new Error('Invalid report status'), { status: 400 });
    }
    const affected = await ReportRepository.updateStatus(id, status);
    if (affected === 0) {
        throw Object.assign(new Error('Report not found'), { status: 404 });
    }
    return { message: `Report #${id} marked as ${status}` };
}

async function getLogs(limit = 50) {
    return LogRepository.findRecent(limit);
}

module.exports = {
    login,
    getDashboardStats,
    getCustomers,
    getProfiles,
    setProfileStatus,
    getReports,
    updateReport,
    getLogs
};
