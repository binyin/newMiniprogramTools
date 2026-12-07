"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BaseTTSProvider = void 0;
/**
 * BaseTTSProvider = TTS Provider 基类：token 刷新+错误包装
 *
 * 职责:
 *   1. 提供 token 刷新抽象方法 (refreshToken)
 *   2. 包装子类错误为 TTSError
 *   3. 提供通用的错误处理模板
 *
 * 禁止:
 *   - 不得包含具体合成逻辑（由子类实现）
 *   - 不得管理音频播放或队列
 *
 * 协作方:
 *   - ITTSProvider → 实现其接口
 *   - 子类 (CloudEdgeTTSProvider, SiliconFlowBaseProvider 等) → 继承本类
 */
const logger_js_1 = require("../../utils/logger.js");
const types_1 = require("./types");
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
class BaseTTSProvider {
    constructor(deps) {
        this.deps = deps;
    }
    async synthesize(req) {
        const start = Date.now();
        let lastErr;
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                logger_js_1.logger.info('TTS', 'Provider_SynthesizeStart', {
                    provider: this.name,
                    attempt,
                    textLength: req.text.length,
                    voice: req.voice
                });
                const { audio, voiceUsed, voiceKind } = await this.doSynthesize(req);
                const result = {
                    audio,
                    provider: this.name,
                    voiceKind,
                    voiceUsed,
                    durationMs: Date.now() - start,
                    bytes: audio.byteLength,
                    attempt
                };
                logger_js_1.logger.info('TTS', 'Provider_SynthesizeSuccess', {
                    provider: this.name,
                    attempt,
                    durationMs: result.durationMs,
                    bytes: result.bytes
                });
                return result;
            }
            catch (e) {
                lastErr = e instanceof types_1.TTSError ? e : this.classifyError(e);
                logger_js_1.logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', {
                    provider: this.name,
                    attempt,
                    code: lastErr.code,
                    retryable: lastErr.retryable,
                    message: lastErr.message
                });
                if (!lastErr.retryable || attempt === 3)
                    throw lastErr;
                await sleep(this.backoff(attempt));
            }
        }
        throw lastErr;
    }
    backoff(attempt) {
        return 1000 * Math.pow(2, attempt - 1);
    }
}
exports.BaseTTSProvider = BaseTTSProvider;
