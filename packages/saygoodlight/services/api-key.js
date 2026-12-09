"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCachedApiKey = getCachedApiKey;
exports.clearCachedApiKey = clearCachedApiKey;
exports.preloadApiKey = preloadApiKey;
exports.fetchApiKey = fetchApiKey;
const logger_js_1 = require("../utils/logger.js");
const crypto_js_1 = require("../utils/crypto.js");
const http_client_js_1 = require("./http-client.js");
const auth_js_1 = require("../runtime/auth.js");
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
    if (!auth_js_1.authSession.getToken())
        return null;
    try {
        const res = await (0, http_client_js_1.apiRequest)('/keys/llm', { method: 'POST', data: { provider } });
        if (res?.code === 0 && res.encryptedKey) {
            const keyData = { encryptedKey: res.encryptedKey, iv: res.iv };
            return (0, crypto_js_1.aes256CbcDecrypt)(keyData.encryptedKey, undefined, keyData.iv);
        }
        logger_js_1.logger.error('ApiKey', 'keys/llm failed', new Error(res?.error || res?.msg || 'keys/llm failed'), { code: res?.code });
        return null;
    }
    catch (e) {
        logger_js_1.logger.error('ApiKey', 'fetchKey failed', e);
        return null;
    }
}
