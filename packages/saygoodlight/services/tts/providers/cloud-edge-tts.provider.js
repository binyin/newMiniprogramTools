"use strict";
// services/tts/providers/cloud-edge-tts.provider.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.CloudEdgeTTSProvider = void 0;
const http_client_js_1 = require("../../http-client.js");
const base_1 = require("../base");
const types_1 = require("../types");
/** 参数类错误文案（服务端 400 返回 code=-1，需要按文案识别为非重试） */
const INVALID_PARAM_HINTS = ['不能为空', '文本过长', '参数'];
class CloudEdgeTTSProvider extends base_1.BaseTTSProvider {
    constructor() {
        super(...arguments);
        this.name = 'cloud';
    }
    async doSynthesize(req) {
        const res = await (0, http_client_js_1.apiRequest)('/tts/edge', {
            method: 'POST',
            data: { text: req.text, voice: req.voice, speed: req.speed ?? 1.0 },
            responseType: 'arraybuffer'
        });
        if (res instanceof ArrayBuffer) {
            return { audio: res, voiceUsed: req.voice, voiceKind: 'public' };
        }
        if (res && (res.code !== undefined || res.error)) {
            throw this.makeBizError(res.code, res.error || res.msg);
        }
        throw new types_1.TTSError('cloud', 'UNKNOWN', 'TTS returned no audio data', false);
    }
    makeBizError(code, err) {
        const detail = err || `cloud TTS error code=${code}`;
        if (code === 401 || detail.includes('token') || detail.includes('登录')) {
            return new types_1.TTSError('cloud', 'UNAUTHORIZED', detail, true, code);
        }
        if (code === 429 || detail.includes('繁忙') || detail.includes('频繁') || detail.includes('rate')) {
            return new types_1.TTSError('cloud', 'RATE_LIMITED', detail, true, code);
        }
        if (code === 400 || INVALID_PARAM_HINTS.some((hint) => detail.includes(hint))) {
            return new types_1.TTSError('cloud', 'INVALID_PARAM', detail, false, code);
        }
        return new types_1.TTSError('cloud', 'UNKNOWN', detail, true, code);
    }
    classifyError(e) {
        if (e instanceof types_1.TTSError)
            return e;
        const msg = String(e?.message || e);
        if (msg.includes('token') || msg.includes('401') || msg.includes('登录已过期')) {
            return new types_1.TTSError('cloud', 'UNAUTHORIZED', msg, true, undefined, e);
        }
        if (msg.includes('rate') || msg.includes('繁忙') || msg.includes('429')) {
            return new types_1.TTSError('cloud', 'RATE_LIMITED', msg, true, undefined, e);
        }
        if (msg.includes('network') || msg.includes('fail') || msg.includes('timeout') || msg.includes('HTTP 5')) {
            return new types_1.TTSError('cloud', 'NETWORK', msg, true, undefined, e);
        }
        return new types_1.TTSError('cloud', 'UNKNOWN', msg, true, undefined, e);
    }
}
exports.CloudEdgeTTSProvider = CloudEdgeTTSProvider;
