"use strict";
// services/tts/providers/cloud-edge-tts.provider.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.CloudEdgeTTSProvider = void 0;
const state_js_1 = require("../../../runtime/state.js");
const cloud_recovery_js_1 = require("../../../utils/cloud-recovery.js");
const base_1 = require("../base");
const types_1 = require("../types");
class CloudEdgeTTSProvider extends base_1.BaseTTSProvider {
    constructor() {
        super(...arguments);
        this.name = 'cloud';
        this.functionName = 'edge-tts-proxy';
    }
    async doSynthesize(req) {
        const openid = wx.getStorageSync('openid') || '';
        const token = state_js_1.state.authToken || '';
        const result = await (0, cloud_recovery_js_1.callWithRecovery)(this.functionName, {
            text: req.text,
            voice: req.voice,
            speed: req.speed ?? 1.0,
            openid,
            token
        });
        const cloudResult = result.result;
        if (cloudResult instanceof ArrayBuffer) {
            return { audio: cloudResult, voiceUsed: req.voice, voiceKind: 'public' };
        }
        const resp = cloudResult || {};
        if (resp.data instanceof ArrayBuffer) {
            return { audio: resp.data, voiceUsed: req.voice, voiceKind: 'public' };
        }
        if (resp.code === 0 && resp.data?.type === 'Buffer' && Array.isArray(resp.data.data)) {
            return { audio: new Uint8Array(resp.data.data).buffer, voiceUsed: req.voice, voiceKind: 'public' };
        }
        if (resp.code !== 0) {
            throw this.makeBizError(resp.code, resp.msg, resp.error);
        }
        throw new types_1.TTSError('cloud', 'UNKNOWN', 'TTS returned no audio data', false);
    }
    makeBizError(code, msg, err) {
        const detail = msg || err || `cloud TTS error code=${code}`;
        if (code === 401 || detail.includes('token')) {
            return new types_1.TTSError('cloud', 'UNAUTHORIZED', detail, true, code);
        }
        if (code === 429 || detail.includes('繁忙') || detail.includes('rate')) {
            return new types_1.TTSError('cloud', 'RATE_LIMITED', detail, true, code);
        }
        return new types_1.TTSError('cloud', 'UNKNOWN', detail, true, code);
    }
    classifyError(e) {
        if (e instanceof types_1.TTSError)
            return e;
        const msg = String(e?.message || e);
        if (msg.includes('token') || msg.includes('401')) {
            return new types_1.TTSError('cloud', 'UNAUTHORIZED', msg, true, undefined, e);
        }
        if (msg.includes('rate') || msg.includes('繁忙') || msg.includes('429')) {
            return new types_1.TTSError('cloud', 'RATE_LIMITED', msg, true, undefined, e);
        }
        if (msg.includes('network') || msg.includes('fail') || msg.includes('timeout')) {
            return new types_1.TTSError('cloud', 'NETWORK', msg, true, undefined, e);
        }
        return new types_1.TTSError('cloud', 'UNKNOWN', msg, true, undefined, e);
    }
}
exports.CloudEdgeTTSProvider = CloudEdgeTTSProvider;
