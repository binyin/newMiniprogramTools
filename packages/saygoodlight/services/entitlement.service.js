"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EntitlementService = void 0;
/**
 * EntitlementService = 全局单例会员+配额
 *
 * 职责:
 *   1. 管理用户 token 缓存与过期检测
 *   2. 查询云端会员状态 (类型、过期时间、每日配额、剩余配额)
 *   3. 消耗配额 (故事生成时调用)
 *   4. 自定义音色配额查询与消耗
 *
 * 禁止:
 *   - 不得管理录音、LLM、TTS 或音频播放
 *   - 不得管理故事会话生命周期
 *   - 不得持久化到 wx.storage（纯内存缓存）
 *
 * 协作方:
 *   - StorySessionManager → 调用它做 canRecord/checkQuota/consumeQuota
 *   - 云函数 validateQuota/consumeQuota → 网络调用目标
 */
const logger_js_1 = require("../utils/logger.js");
const cloud_recovery_js_1 = require("../utils/cloud-recovery.js");
class EntitlementService {
    constructor() {
        this.cache = null;
    }
    init(authData) {
        const oldMembership = this.cache?.membership || null;
        this.cache = {
            token: authData?.token || '',
            tokenExpires: authData?.expires_timestamp || 0,
            membership: oldMembership
        };
    }
    canRecord() {
        if (!this.cache)
            return { allowed: false, reason: 'notReady' };
        if (!this.cache.token || this.cache.tokenExpires < Date.now()) {
            return { allowed: false, reason: 'tokenExpired' };
        }
        return { allowed: true };
    }
    async checkQuota(openid, token) {
        try {
            logger_js_1.logger.debug('Entitlement', 'checkQuota start', { openid: this.maskOpenid(openid) });
            const result = await (0, cloud_recovery_js_1.callWithRecovery)('checkMembership', { openid, token });
            const res = result?.result || result;
            const maskedOpenid = this.maskOpenid(openid);
            logger_js_1.logger.info('Entitlement', 'checkQuota response', { openid: maskedOpenid, code: res?.code, allowed: res?.allowed });
            if (res?.code === 0) {
                this.setMembership(this.mapCheckQuotaResponse(res));
                return { allowed: res.allowed, reason: res.reason };
            }
            logger_js_1.logger.error('Entitlement', 'checkQuota failed', { openid: maskedOpenid, code: res?.code, error: res?.error });
            return { allowed: false, reason: 'checkFailed' };
        }
        catch (e) {
            logger_js_1.logger.error('Entitlement', 'checkQuota error', e, { openid: this.maskOpenid(openid) });
            return { allowed: false, reason: 'checkFailed' };
        }
    }
    async consumeQuota(storyId, prompt = '') {
        if (!this.cache) {
            logger_js_1.logger.error('Entitlement', 'consumeQuota', new Error('cache not initialized'), {});
            return { remaining: 0, success: false };
        }
        const openid = wx.getStorageSync('openid') || '';
        const token = this.cache.token;
        const maskedOpenid = this.maskOpenid(openid);
        logger_js_1.logger.debug('Entitlement', 'consumeQuota start', { storyId, openid: maskedOpenid });
        if (!openid || !token) {
            logger_js_1.logger.error('Entitlement', 'consumeQuota', new Error('missing credentials'), {
                openid: maskedOpenid, hasOpenid: !!openid, hasToken: !!token
            });
            return { remaining: 0, success: false };
        }
        try {
            const result = await (0, cloud_recovery_js_1.callWithRecovery)('consumeQuota', { openid, token, storyId, prompt });
            const res = result?.result || result;
            if (res?.code === 0) {
                this.updateRemainingQuota(res.remaining_quota);
                return { remaining: res.remaining_quota, success: true };
            }
            return { remaining: 0, success: false };
        }
        catch (e) {
            logger_js_1.logger.error('Entitlement', 'consumeQuota error', e, { storyId, openid: maskedOpenid });
            return { remaining: 0, success: false };
        }
    }
    getMembership() {
        return this.cache?.membership || null;
    }
    maskOpenid(openid) {
        return openid ? openid.substring(0, 6) + '...' : '';
    }
    mapCheckQuotaResponse(res) {
        return {
            membershipType: res.membership_type || 0,
            expireDate: res.expire_date ? res.expire_date.split('T')[0] : null,
            dailyQuota: res.daily_quota || 0,
            remainingQuota: res.remaining_quota || 0
        };
    }
    setMembership(data) {
        if (!this.cache)
            return;
        this.cache.membership = { ...(this.cache.membership || {}), ...data };
    }
    updateRemainingQuota(remaining) {
        if (!this.cache?.membership)
            return;
        this.cache.membership.remainingQuota = remaining;
    }
    getState() {
        return this.cache ? { ...this.cache } : null;
    }
}
exports.EntitlementService = EntitlementService;
