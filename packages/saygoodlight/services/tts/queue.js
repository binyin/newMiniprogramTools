"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TtsQueue = void 0;
/**
 * TtsQueue = 段落级 TTS 队列，并发控制+去重
 *
 * 职责:
 *   1. 管理段落级 TTS 合成任务队列
 *   2. 并发控制：限制同时进行的合成请求数
 *   3. 去重：相同段落不重复合成
 *   4. 合成完成后触发 onAudioReady 回调
 *
 * 禁止:
 *   - 不得管理音频播放（仅产出音频 URL）
 *   - 不得执行 LLM 调用或 ASR 录音
 *   - 不得管理会话生命周期
 *
 * 协作方:
 *   - TtsSynthesizer → 调用它执行单次合成
 *   - StoryPlayer → 被它持有和管理，驱动段落合成
 */
const logger_js_1 = require("../../utils/logger.js");
/**
 * TtsQueue = "段落 → synthesizer 合成" 队列
 *
 * 职责边界 (关键):
 *   - 只管 "段落 → 合成" 的派发, *不管* voice 是什么
 *   - voice 由 StoryPlayer 在 enqueue 时注入 (因为 voice 跟"当前选的角色"挂钩)
 *   - clearFrom(i) 用于"切角色时清掉 i 之后所有未完成任务"
 *   - *不* 存 audio 文件 (由 StoryPlayer/StorySession 调 CacheManager.saveAudioBuffer)
 *
 * 不做的事:
 *   - 不持有 provider (provider 在 synthesizer 里)
 *   - 不存配置 (配置在 StoryPlayer 里)
 *   - 不调 play (播放是 GlobalAudioPlayer 的事)
 *   - 不存文件 (存文件是 CacheManager 的事)
 */
class TtsQueue {
    constructor(synthesizer, callbacks = {}, maxConcurrent = 3) {
        this.synthesizer = synthesizer;
        this.callbacks = callbacks;
        this.items = new Map();
        this.runningCount = 0;
        this.maxConcurrent = maxConcurrent;
        logger_js_1.logger.debug('TtsQueue', 'created', { maxConcurrent });
    }
    bindCallbacks(cb) {
        this.callbacks = cb;
    }
    enqueue(index, text, voice, storyId = '') {
        if (this.items.has(index)) {
            logger_js_1.logger.debug('TtsQueue', 'Enqueue_Ignored_Duplicate', { index, storyId });
            return;
        }
        this.items.set(index, { index, text, voice, storyId, status: 'pending' });
        logger_js_1.logger.debug('TtsQueue', 'Enqueue', { index, storyId, voice, queueSize: this.items.size });
        this.tick();
    }
    /**
     * 清掉 index 及之后所有非 done 的任务
     * - pending: 从 map 删除
     * - converting: 从 map 删除 (in-flight Promise 完成时 runOne 检查 !this.items.has(i) 决定忽略)
     * - done: 保留 (audio 文件已生成, 不浪费)
     * - error: 从 map 删除
     *
     * 关键: 不管状态, i>=index 的全部 delete (除 done 状态)
     * regenerateFrom(i) 重新入队时, 这些 index 不在 map, enqueue 不会 ignored
     */
    clearFrom(index) {
        let cleared = 0;
        for (const [i, item] of this.items) {
            if (i < index)
                continue;
            if (item.status === 'done')
                continue;
            this.items.delete(i);
            cleared++;
        }
        logger_js_1.logger.info('TtsQueue', 'ClearFrom', { index, cleared, remaining: this.items.size });
        return cleared;
    }
    getStatus() {
        let pending = 0, converting = 0, done = 0, error = 0;
        for (const item of this.items.values()) {
            if (item.status === 'pending')
                pending++;
            else if (item.status === 'converting')
                converting++;
            else if (item.status === 'done')
                done++;
            else
                error++;
        }
        return { pending, converting, done, error };
    }
    destroy() {
        logger_js_1.logger.debug('TtsQueue', 'destroy', { remaining: this.items.size, running: this.runningCount });
        this.items.clear();
        this.runningCount = 0;
    }
    tick() {
        if (this.runningCount >= this.maxConcurrent)
            return;
        const next = [...this.items.values()].find(i => i.status === 'pending');
        if (!next)
            return;
        next.status = 'converting';
        this.runningCount++;
        void this.runOne(next);
    }
    async runOne(item) {
        const taskIndex = item.index;
        try {
            const result = await this.synthesizer.synthesize(item.text, item.voice, 1.0, item.storyId);
            // 如果 item 已被 clearFrom 删除, 忽略回调 (避免上层误以为合成成功)
            if (!this.items.has(taskIndex)) {
                logger_js_1.logger.debug('TtsQueue', 'ItemDone_AfterClear_Ignored', { index: taskIndex, storyId: item.storyId });
                return;
            }
            const cur = this.items.get(taskIndex);
            cur.status = 'done';
            this.callbacks.onAudioReady?.(taskIndex, result.audio);
            logger_js_1.logger.debug('TtsQueue', 'ItemDone', { index: taskIndex, storyId: item.storyId });
        }
        catch (e) {
            if (!this.items.has(taskIndex)) {
                logger_js_1.logger.debug('TtsQueue', 'ItemError_AfterClear_Ignored', { index: taskIndex, storyId: item.storyId });
                return;
            }
            const cur = this.items.get(taskIndex);
            cur.status = 'error';
            cur.error = e?.message || 'unknown';
            this.callbacks.onError?.(taskIndex, cur.error);
            logger_js_1.logger.warn('TtsQueue', 'ItemError', { index: taskIndex, storyId: item.storyId, error: cur.error });
        }
        finally {
            this.runningCount--;
            this.tick();
        }
    }
}
exports.TtsQueue = TtsQueue;
