"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callWithRecovery = callWithRecovery;
/**
 * 通用 API 调用入口（Task 16 / R184）
 *
 * 已去云化：不再有 wx.cloud.init / callFunction / 云函数名映射。
 * 会话过期（401）自动刷新并重放一次的行为由 http-client 统一实现。
 */
const http_client_js_1 = require("../services/http-client.js");
async function callWithRecovery(path, data, options) {
    return (0, http_client_js_1.apiRequest)(path, {
        method: options?.method || 'POST',
        data,
        headers: options?.headers,
        responseType: options?.responseType
    });
}
