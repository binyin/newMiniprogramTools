"use strict";
// 微信云 SDK 会话恢复工具
// 解决长时间后台后云 session 过期导致的云函数调用失败
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureCloudReady = ensureCloudReady;
exports.recoverCloudSession = recoverCloudSession;
exports.callWithRecovery = callWithRecovery;
const logger_js_1 = require("./logger.js");
const state_js_1 = require("../runtime/state.js");
const CLOUD_ENV = 'cloud1-0guiskpadbfb2681';
const SESSION_ERROR_PATTERNS = [
    'session',
    'login',
    'token',
    'auth',
    'expire',
    'SIGN_TICKET',
    'cloud.callFunction:fail'
];
let isRecovering = false;
function isSessionError(errMsg) {
    const msg = (errMsg || '').toLowerCase();
    return SESSION_ERROR_PATTERNS.some(pattern => msg.includes(pattern.toLowerCase()));
}
async function ensureCloudReady() {
    if (!isCloudAvailable()) {
        logger_js_1.logger.warn('CloudRecovery', 'wx.cloud not available');
        return false;
    }
    return true;
}
async function recoverCloudSession() {
    if (isRecovering) {
        logger_js_1.logger.warn('CloudRecovery', 'recovery already in progress');
        return false;
    }
    isRecovering = true;
    try {
        logger_js_1.logger.info('CloudRecovery', 'starting session recovery');
        const wxAny = wx;
        // Step 1: Re-initialize cloud SDK
        try {
            wxAny.cloud.init({ env: CLOUD_ENV });
            logger_js_1.logger.info('CloudRecovery', 'cloud.init success');
        }
        catch (e) {
            logger_js_1.logger.error('CloudRecovery', 'cloud.init failed', e);
            return false;
        }
        // Step 2: Refresh auth token via getAuth
        try {
            const authResult = await wxAny.cloud.callFunction({
                name: 'getAuth',
                data: {}
            });
            const authData = authResult.result || {};
            if (authData.code === 0) {
                (0, state_js_1.setAuthToken)(authData.token);
                wxAny.setStorageSync('auth_data', authData);
                wxAny.setStorageSync('userData', authData);
                // Refresh entitlement cache
                if (state_js_1.state.entitlement) {
                    state_js_1.state.entitlement.init(authData);
                }
                logger_js_1.logger.info('CloudRecovery', 'auth refresh success');
                return true;
            }
            else {
                logger_js_1.logger.error('CloudRecovery', 'getAuth failed', { code: authData.code, msg: authData.msg });
                return false;
            }
        }
        catch (e) {
            logger_js_1.logger.error('CloudRecovery', 'getAuth call failed', e);
            return false;
        }
    }
    finally {
        isRecovering = false;
    }
}
async function callWithRecovery(name, data, maxRetries = 1) {
    const wxAny = wx;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const result = await wxAny.cloud.callFunction({ name, data });
            return result;
        }
        catch (e) {
            const errMsg = e.errMsg || e.message || '';
            if (attempt < maxRetries && isSessionError(errMsg)) {
                logger_js_1.logger.warn('CloudRecovery', 'session error detected, recovering', {
                    cloudFunction: name,
                    attempt: attempt + 1,
                    error: errMsg
                });
                const recovered = await recoverCloudSession();
                if (!recovered) {
                    logger_js_1.logger.error('CloudRecovery', 'recovery failed, aborting retry', { cloudFunction: name });
                    throw e;
                }
                logger_js_1.logger.info('CloudRecovery', 'recovery success, retrying', { cloudFunction: name });
                continue;
            }
            logger_js_1.logger.error('CloudRecovery', 'call failed', e, {
                cloudFunction: name,
                attempt: attempt + 1,
                error: errMsg
            });
            throw e;
        }
    }
}
function isCloudAvailable() {
    return !!wx.cloud;
}
