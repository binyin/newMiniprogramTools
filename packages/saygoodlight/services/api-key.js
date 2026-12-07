"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCachedApiKey = getCachedApiKey;
exports.clearCachedApiKey = clearCachedApiKey;
exports.preloadApiKey = preloadApiKey;
exports.fetchApiKey = fetchApiKey;
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
const crypto_js_1 = require("../utils/crypto.js");
const cloud_recovery_js_1 = require("../utils/cloud-recovery.js");
const keyCache = new Map();
function getCachedApiKey(provider) {
    return keyCache.get(provider) || null;
}
function clearCachedApiKey(provider) {
    if (provider) {
        keyCache.delete(provider);
    }
    else {
        keyCache.clear();
    }
}
async function preloadApiKey(provider = 'siliconflow') {
    if (keyCache.has(provider))
        return keyCache.get(provider);
    const key = await fetchApiKey(provider);
    if (key)
        keyCache.set(provider, key);
    return key;
}
async function fetchApiKey(provider = 'siliconflow') {
    const wxAny = wx;
    const openid = wxAny.getStorageSync('openid') || '';
    const token = state_js_1.state.authToken || '';
    if (!openid || !token) {
        return null;
    }
    try {
        const res = await (0, cloud_recovery_js_1.callWithRecovery)('get-api-key', { openid, token, provider });
        const result = res.result || {};
        if (result.code === 0) {
            const keyData = { encryptedKey: result.encryptedKey, iv: result.iv };
            return (0, crypto_js_1.aes256CbcDecrypt)(keyData.encryptedKey, undefined, keyData.iv);
        }
        logger_js_1.logger.error('ApiKey', 'get-api-key failed', new Error(result.msg || 'get-api-key failed'), { code: result.code });
        return null;
    }
    catch (e) {
        logger_js_1.logger.error('ApiKey', 'fetchKey failed', e);
        return null;
    }
}
