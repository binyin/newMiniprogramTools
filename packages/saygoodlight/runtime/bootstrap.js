"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshSessionIfNeeded = refreshSessionIfNeeded;
exports.checkMembership = checkMembership;
exports.handleLaunchQuery = handleLaunchQuery;
exports.handleShow = handleShow;
exports.boot = boot;
exports.onAuthReady = onAuthReady;
exports.getEntitlement = getEntitlement;
/**
 * 分包启动编排：替代独立小程序的 App()。
 *
 * 职责
 *   - boot()：幂等启动（HTTP 客户端、默认存储、控制器、录音授权、登录）
 *   - handleLaunchQuery(options)：保存分享 query，供暖启动消费
 *   - handleShow(options)：回到前台时保存 query 并恢复会话
 *   - onAuthReady(cb)：登录就绪回调
 *   - getEntitlement()：取会员权益服务
 *
 * 错误处理：所有失败只记日志，不抛出，避免阻断页面渲染。
 */
const logger_1 = require("../utils/logger");
const makestory_controller_1 = require("../services/makestory.controller");
const entitlement_service_1 = require("../services/entitlement.service");
const http_client_1 = require("../services/http-client");
const auth_1 = require("./auth");
const config_1 = require("./config");
const state_1 = require("./state");
const DEFAULT_CUSTOM_ROLE_LIMIT = 5;
const API_BASE_URL_STORAGE_KEY = 'api_base_url';
let booted = false;
/** 解析 API base：Storage 覆盖优先（联调/切域名），否则用配置 */
function resolveApiBaseUrl() {
    try {
        const override = wx.getStorageSync(API_BASE_URL_STORAGE_KEY);
        if (typeof override === 'string' && override)
            return override;
    }
    catch (e) {
        logger_1.logger.error('App', 'read api_base_url error', e, {});
    }
    return config_1.API_BASE_URL;
}
/** 初始化 HTTP 客户端（失败只记录，不阻断页面） */
function initHttp() {
    try {
        const started = Date.now();
        (0, http_client_1.configureHttpClient)({ baseUrl: resolveApiBaseUrl(), appId: config_1.APP_ID, session: auth_1.authSession });
        logger_1.logger.info('App', 'HttpInitDone', { duration: Date.now() - started });
    }
    catch (e) {
        logger_1.logger.error('App', 'initHttp error', e, {});
    }
}
/** 写入本地默认配置 */
function initStorage() {
    try {
        const defaults = {
            playbackSpeed: 1.0,
            bgmRatio: 30,
            darkMode: true,
            currentStory: null,
            playProgress: 0,
            autoFadeMinutes: 30
        };
        Object.keys(defaults).forEach((key) => {
            if (!wx.getStorageSync(key))
                wx.setStorageSync(key, defaults[key]);
        });
    }
    catch (e) {
        logger_1.logger.error('App', 'initStorage error', e, {});
    }
}
/** 申请录音权限并记录结果 */
async function initRecordingAuth() {
    const started = Date.now();
    logger_1.logger.info('App', 'RecordingAuthStart', { timestamp: started });
    try {
        const setting = await wx.getSetting();
        const authSetting = setting.authSetting || {};
        logger_1.logger.info('App', 'GetSettingDone', { duration: Date.now() - started, record: authSetting['scope.record'] });
        if (authSetting['scope.record'] === true) {
            wx.setStorageSync('recordingAuth', 'authorized');
            return;
        }
        await wx.authorize({ scope: 'scope.record' });
        wx.setStorageSync('recordingAuth', 'authorized');
    }
    catch (e) {
        wx.setStorageSync('recordingAuth', 'denied');
        logger_1.logger.info('App', 'RecordingAuthDone', { duration: Date.now() - started, result: 'denied' });
    }
}
/** 拉取并缓存自定义角色数量上限 */
async function loadRoleLimit(authData) {
    try {
        const res = await (0, http_client_1.apiRequest)('/config?key=custom_role_limit');
        const limit = res && res.code === 0 && Number(res.config) > 0 ? Number(res.config) : DEFAULT_CUSTOM_ROLE_LIMIT;
        authData.custom_role_limit = limit;
        wx.setStorageSync('auth_data', authData);
        logger_1.logger.info('App', 'roleLimit cached', { limit });
    }
    catch (e) {
        authData.custom_role_limit = DEFAULT_CUSTOM_ROLE_LIMIT;
        wx.setStorageSync('auth_data', authData);
        logger_1.logger.warn('App', 'getConfig roleLimit failed, fallback to default', { error: e.message });
    }
}
/** 登录并初始化会员权益 */
async function initUserAndAuth() {
    const started = Date.now();
    logger_1.logger.info('App', 'GetAuthStart', { timestamp: started });
    try {
        const token = await auth_1.authSession.ensureLogin();
        const openid = wx.getStorageSync('openid');
        const stored = wx.getStorageSync('auth_data');
        const authData = stored && typeof stored === 'object' ? stored : {};
        logger_1.logger.info('App', 'GetAuthDone', { duration: Date.now() - started, code: 0 });
        if (!openid) {
            logger_1.logger.error('App', 'getAuth openid missing', new Error('getAuth openid missing'), {});
            return;
        }
        (0, state_1.setAuthToken)(token);
        authData.openid = authData.openid || openid;
        authData.token = authData.token || token;
        wx.setStorageSync('auth_data', authData);
        wx.setStorageSync('userData', authData);
        await loadRoleLimit(authData);
        state_1.state.entitlement?.init(authData);
        state_1.state.controller?.setCredentials(openid, token);
        logger_1.logger.info('App', 'getAuth suc', { msg: 'http login ok' });
        notifyAuthReady();
    }
    catch (e) {
        logger_1.logger.error('App', 'initUserAndAuth error', e, {});
    }
}
/** 通知所有等待登录就绪的回调 */
function notifyAuthReady() {
    (0, state_1.markAuthReady)().forEach((cb) => {
        try {
            cb();
        }
        catch (e) {
            logger_1.logger.error('App', 'authReady callback error', e, {});
        }
    });
}
/** 恢复到前台时刷新登录态与权益凭据 */
async function refreshSessionIfNeeded() {
    const started = Date.now();
    try {
        const openid = wx.getStorageSync('openid');
        if (!openid)
            return;
        const token = await auth_1.authSession.refresh();
        if (!token)
            return;
        const authData = wx.getStorageSync('auth_data');
        if (authData) {
            state_1.state.entitlement?.init(authData);
            wx.setStorageSync('userData', authData);
        }
        state_1.state.controller?.setCredentials(openid, token);
        logger_1.logger.info('App', 'SessionRefreshed', { duration: Date.now() - started });
    }
    catch (e) {
        logger_1.logger.error('App', 'refreshSessionIfNeeded error', e, {});
    }
}
/** 查询会员状态 */
async function checkMembership(openid) {
    try {
        const r = await (0, http_client_1.apiRequest)('/users/me');
        return {
            membership_type: r.membership_type || 0,
            remaining_quota: r.remaining_quota || 0,
            expire_date: r.expire_date || null,
            allowed: r.allowed
        };
    }
    catch (e) {
        logger_1.logger.error('App', 'checkMembership error', e, {});
        return { membership_type: 0, remaining_quota: 0, expire_date: null };
    }
}
/** 把 options.query 规整为查询串 */
function normalizeQuery(rawQuery) {
    if (typeof rawQuery === 'string')
        return rawQuery;
    if (rawQuery && typeof rawQuery === 'object') {
        const parts = [];
        for (const key of Object.keys(rawQuery)) {
            const value = rawQuery[key];
            if (value == null)
                continue;
            parts.push(key + '=' + (typeof value === 'string' ? value : String(value)));
        }
        return parts.join('&');
    }
    if (rawQuery != null)
        return String(rawQuery);
    return '';
}
/** 保存分享 query（暖启动消费用） */
function handleLaunchQuery(options) {
    try {
        const rawQuery = options ? options.query : null;
        const query = normalizeQuery(rawQuery);
        logger_1.logger.info('App', 'OnShowReceived', {
            hasQuery: !!query,
            queryType: rawQuery == null ? 'null' : typeof rawQuery,
            queryLength: query.length,
            queryPreview: query.substring(0, 80)
        });
        if (!query)
            return;
        (0, state_1.setPendingShareQuery)({ query, receivedAt: Date.now() });
        logger_1.logger.info('App', 'PendingShareQueryStored', { queryLength: query.length });
    }
    catch (e) {
        logger_1.logger.error('App', 'handleLaunchQuery error', e, {});
    }
}
/** 解析本次进入小程序携带的 query：优先页面参数，其次取进入参数 */
function resolveEntryQuery(options) {
    if (options && options.query)
        return options.query;
    try {
        if (typeof wx.getEnterOptionsSync === 'function') {
            const enter = wx.getEnterOptionsSync();
            if (enter && enter.query)
                return enter.query;
        }
    }
    catch (e) {
        logger_1.logger.error('App', 'getEnterOptions error', e, {});
    }
    return null;
}
/** 回到前台：保存 query 并尝试恢复会话 */
async function handleShow(options) {
    handleLaunchQuery({ query: resolveEntryQuery(options) });
    await refreshSessionIfNeeded();
}
/** 幂等启动分包运行时 */
function boot() {
    if (booted)
        return;
    booted = true;
    const started = Date.now();
    (0, logger_1.initRealtimeLog)(config_1.APP_LOG_TAG);
    logger_1.logger.info('App', 'BootStart', { timestamp: started });
    initHttp();
    state_1.state.entitlement = new entitlement_service_1.EntitlementService();
    initStorage();
    const controllerStarted = Date.now();
    state_1.state.controller = new makestory_controller_1.MakeStoryController({});
    logger_1.logger.info('App', 'ControllerCreated', { duration: Date.now() - controllerStarted });
    initRecordingAuth();
    initUserAndAuth();
    logger_1.logger.info('App', 'OnLaunchEnd', { duration: Date.now() - started });
}
/** 登录就绪回调：已就绪立即执行，否则排队 */
function onAuthReady(callback) {
    if (state_1.state.authReady) {
        callback();
        return;
    }
    state_1.state.authReadyCallbacks.push(callback);
}
/** 取会员权益服务 */
function getEntitlement() {
    return state_1.state.entitlement;
}
