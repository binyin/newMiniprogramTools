"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.authSession = void 0;
/**
 * 登录会话（Task 16 / R182）
 *
 * 职责
 *   - getToken：state.authToken → Storage auth_token → null
 *   - refresh：wx.login → POST /auth/login，登录单飞（并发只调一次 wx.login）
 *   - ensureLogin：有 token 直接返回，否则 refresh
 *
 * 登录成功落 Storage：auth_token / openid / auth_data（保留既有 custom_role_limit）。
 */
const http_client_1 = require("../services/http-client");
const state_1 = require("./state");
const LOGIN_PATH = '/auth/login';
const TOKEN_KEY = 'auth_token';
const OPENID_KEY = 'openid';
const AUTH_DATA_KEY = 'auth_data';
let loginPromise = null;
/** 取本地 token：state 优先，其次 Storage */
function getToken() {
    if (state_1.state.authToken)
        return state_1.state.authToken;
    const stored = wx.getStorageSync(TOKEN_KEY);
    return typeof stored === 'string' && stored ? stored : null;
}
/** 登录单飞：并发调用共用同一个 Promise */
function refresh() {
    if (!loginPromise) {
        loginPromise = login().finally(() => { loginPromise = null; });
    }
    return loginPromise;
}
/** 有 token 直接返回，否则发起登录 */
async function ensureLogin() {
    const existing = getToken();
    if (existing)
        return existing;
    return refresh();
}
/** 完整登录流程 */
async function login() {
    const code = await requestLoginCode();
    const res = await (0, http_client_1.apiRequest)(LOGIN_PATH, { method: 'POST', data: { code } });
    if (!res || res.code !== 0 || !res.token || !res.openid) {
        throw new Error((res && (res.error || res.msg)) || '登录失败');
    }
    (0, state_1.setAuthToken)(res.token);
    wx.setStorageSync(TOKEN_KEY, res.token);
    wx.setStorageSync(OPENID_KEY, res.openid);
    wx.setStorageSync(AUTH_DATA_KEY, buildAuthData(res));
    return res.token;
}
/** 取 wx.login 的 code */
function requestLoginCode() {
    return new Promise((resolve, reject) => {
        if (typeof wx.login !== 'function') {
            reject(new Error('登录失败：wx.login 不可用'));
            return;
        }
        wx.login({
            success: (res) => {
                if (res && res.code)
                    resolve(res.code);
                else
                    reject(new Error('登录失败：wx.login 未返回 code'));
            },
            fail: (err) => reject(new Error('登录失败：' + (err?.errMsg || 'wx.login fail')))
        });
    });
}
/** 登录响应作为 auth_data，保留既有 custom_role_limit */
function buildAuthData(res) {
    const authData = { ...res };
    let previous = wx.getStorageSync(AUTH_DATA_KEY);
    try {
        if (typeof previous === 'string')
            previous = JSON.parse(previous);
    }
    catch (e) {
        previous = null;
    }
    if (previous && typeof previous === 'object' && previous.custom_role_limit != null) {
        authData.custom_role_limit = previous.custom_role_limit;
    }
    return authData;
}
exports.authSession = { getToken, refresh, ensureLogin };
