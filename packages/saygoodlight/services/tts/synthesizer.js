"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TtsSynthesizer = void 0;
/**
 * TtsSynthesizer = 单次 TTS 合成调用，管理 provider 生命周期
 *
 * 职责:
 *   1. 执行单次 TTS 合成调用 (synthesize)
 *   2. 持有可热替换的 ITTSProvider (setProvider 原子切换)
 *   3. 不管队列/状态/配置（由 TtsQueue 和 StoryPlayer 管理）
 *
 * 禁止:
 *   - 不得管理音频播放队列（由 AudioQueueManager 管理）
 *   - 不得执行 LLM 调用或 ASR 录音
 *   - 不得管理会话生命周期
 *
 * 协作方:
 *   - ITTSProvider → 持有引用，执行具体合成
 *   - TtsQueue → 被它调用，执行队列中的合成任务
 *   - StoryPlayer → 被它持有和管理
 */
const logger_js_1 = require("../../utils/logger.js");
/**
 * TtsSynthesizer = "给我 text+voice, 给我 audio"
 *
 * 职责边界 (关键):
 *   - 只做"单次合成调用", 不管队列/状态/配置
 *   - 持有一个可热替换的 ITTSProvider
 *   - setProvider 是 *原子* 的: 不影响飞行中任务, 下一个任务用新 provider
 *
 * 为什么单独存在?
 *   - 让 "切角色" 变成 "换 provider 实例" 的 trivial 操作
 *   - 把"配置 (voice/customVoiceUri)" 和 "队列" 解耦
 */
class TtsSynthesizer {
    constructor(provider) {
        this.provider = provider;
        logger_js_1.logger.debug('TtsSynthesizer', 'Init', { provider: provider.name });
    }
    async synthesize(text, voice, speed = 1.0, storyId) {
        logger_js_1.logger.info('TtsSynthesizer', 'Synthesize', { storyId, voice, speed, textLength: text.length });
        const req = { text, voice, speed };
        return this.provider.synthesize(req);
    }
    setProvider(provider) {
        const oldName = this.provider.name;
        const newName = provider.name;
        if (oldName === newName) {
            logger_js_1.logger.debug('TtsSynthesizer', 'SetProvider_SameProvider', { name: newName });
            return;
        }
        logger_js_1.logger.info('TtsSynthesizer', 'SetProvider', { oldProvider: oldName, newProvider: newName });
        this.provider = provider;
    }
    getProviderName() {
        return this.provider.name;
    }
}
exports.TtsSynthesizer = TtsSynthesizer;
