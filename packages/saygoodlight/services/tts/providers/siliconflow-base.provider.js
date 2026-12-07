"use strict";
// services/tts/providers/siliconflow-base.provider.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.SiliconFlowBaseTTSProvider = void 0;
const logger_js_1 = require("../../../utils/logger.js");
const base_1 = require("../base");
const types_1 = require("../types");
function decodeBodyPreview(buf) {
    if (!buf || buf.byteLength === 0)
        return '';
    const bytes = new Uint8Array(buf).slice(0, 200);
    try {
        return String.fromCharCode.apply(null, Array.from(bytes));
    }
    catch {
        return `<${buf.byteLength} bytes>`;
    }
}
class SiliconFlowBaseTTSProvider extends base_1.BaseTTSProvider {
    constructor() {
        super(...arguments);
        this.name = 'siliconflow';
        this.baseUrl = 'https://api.siliconflow.cn';
        this.model = 'FunAudioLLM/CosyVoice2-0.5B';
    }
    async getApiKey() {
        const key = await this.deps.getApiKey('siliconflow');
        if (!key) {
            throw new types_1.TTSError('siliconflow', 'INVALID_PARAM', 'API key not configured', false);
        }
        return key;
    }
    async callSiliconflow(req, body) {
        const apiKey = await this.getApiKey();
        logger_js_1.logger.debug('TTS', 'CallSiliconflow_RequestStart', { voice: req.voice, textLength: req.text.length, model: this.model });
        try {
            const res = await this.requestSiliconflow(apiKey, body);
            return this.validateTtsResponse(res, req);
        }
        catch (e) {
            if (e instanceof types_1.TTSError)
                throw e;
            logger_js_1.logger.error('TTS', 'CallSiliconflow_RequestFail', e, { voice: req.voice, textLength: req.text.length });
            throw e;
        }
    }
    requestSiliconflow(apiKey, body) {
        return new Promise((resolve, reject) => {
            ;
            wx.request({
                url: `${this.baseUrl}/v1/audio/speech`,
                method: 'POST',
                responseType: 'arraybuffer',
                header: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                data: body,
                success: resolve,
                fail: reject
            });
        });
    }
    validateTtsResponse(res, req) {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            const bodyPreview = decodeBodyPreview(res.data);
            logger_js_1.logger.warn('TTS', 'CallSiliconflow_HttpError', { statusCode: res.statusCode, bodyPreview, voice: req.voice });
            throw new types_1.TTSError('siliconflow', 'UNKNOWN', `HTTP ${res.statusCode}: ${bodyPreview}`, true, res.statusCode);
        }
        if (!res.data || res.data.byteLength === 0) {
            throw new types_1.TTSError('siliconflow', 'UNKNOWN', 'TTS returned empty audio data', true);
        }
        return res.data;
    }
    classifyError(e) {
        if (e instanceof types_1.TTSError)
            return e;
        const msg = String(e?.message || e);
        if (msg.includes('401') || msg.includes('unauthorized')) {
            return new types_1.TTSError('siliconflow', 'UNAUTHORIZED', msg, false, undefined, e);
        }
        if (msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) {
            return new types_1.TTSError('siliconflow', 'RATE_LIMITED', msg, true, undefined, e);
        }
        if (msg.includes('network') || msg.includes('timeout')) {
            return new types_1.TTSError('siliconflow', 'NETWORK', msg, true, undefined, e);
        }
        return new types_1.TTSError('siliconflow', 'UNKNOWN', msg, true, undefined, e);
    }
}
exports.SiliconFlowBaseTTSProvider = SiliconFlowBaseTTSProvider;
