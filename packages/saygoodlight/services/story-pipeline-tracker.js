"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StoryPipelineTracker = void 0;
/**
 * StoryPipelineTracker = 纯被动观察者，采集管线各阶段时间戳
 *
 * 职责:
 *   1. 记录管线各阶段时间戳 (录音→ASR→LLM→TTS→首次播放)
 *   2. 计算各阶段耗时，输出结构化 PipelineLog
 *   3. 每段落 TTS 耗时记录 (ttsTimings)
 *
 * 禁止:
 *   - 不得控制任何管线行为（纯观察者）
 *   - 不得修改会话状态、音频播放或故事生成
 *
 * 协作方:
 *   - StorySessionManager → 注入并驱动各阶段记录
 *   - StorySession → 调用 onTtsStart/onTtsEnd 记录 TTS 耗时
 */
const logger_1 = require("../utils/logger");
class StoryPipelineTracker {
    constructor(storyId = '') {
        this.recordStartTime = 0;
        this.releaseTime = 0;
        this.asrEndTime = 0;
        this.asrText = '';
        this.llmStartTime = 0;
        this.llmEndTime = 0;
        this.llmTextLength = 0;
        this.paragraphCount = 0;
        this.firstAudioReadyTime = 0;
        this.firstAudioPlayedTime = 0;
        this.ttsTimings = [];
        this.llmParagraphTimings = [];
        this.ttsWaitStartTime = 0;
        this.ttsWaitMax = 0;
        this.error = '';
        this.flushed = false;
        this.storyId = storyId;
    }
    getStoryId() {
        return this.storyId;
    }
    onRecordStart() {
        if (this.recordStartTime > 0)
            return;
        this.recordStartTime = Date.now();
        logger_1.logger.logUserAction('story_pipeline_record_start', { storyId: this.storyId, timestamp: this.recordStartTime });
    }
    onRecordEnd() {
        if (this.releaseTime > 0)
            return;
        this.releaseTime = Date.now();
        const audioDuration = this.releaseTime - this.recordStartTime;
        logger_1.logger.logUserAction('story_pipeline_record_end', { storyId: this.storyId, timestamp: this.releaseTime, audioDuration });
    }
    onAsrResult(text) {
        this.asrEndTime = Date.now();
        this.asrText = text;
        const asrDuration = this.asrEndTime - this.releaseTime;
        logger_1.logger.logUserAction('story_pipeline_asr_result', { storyId: this.storyId, timestamp: this.asrEndTime, textLength: text.length, asrDuration });
    }
    onTextInput(text) {
        this.asrEndTime = Date.now();
        this.asrText = text;
        logger_1.logger.logUserAction('story_pipeline_text_input', {
            storyId: this.storyId,
            timestamp: this.asrEndTime,
            textLength: text.length
        });
    }
    onLlmStart() {
        this.llmStartTime = Date.now();
        logger_1.logger.logUserAction('story_pipeline_llm_start', { storyId: this.storyId, timestamp: this.llmStartTime });
    }
    onLlmParagraphArrived(index) {
        this.llmParagraphTimings.push({ index, arrivedAt: Date.now() });
        logger_1.logger.logUserAction('story_pipeline_llm_paragraph', { storyId: this.storyId, index, timestamp: Date.now() });
    }
    onFirstAudioReady() {
        if (this.firstAudioReadyTime > 0)
            return;
        this.firstAudioReadyTime = Date.now();
        const prepareDuration = this.releaseTime > 0 ? this.firstAudioReadyTime - this.releaseTime : 0;
        logger_1.logger.logUserAction('story_pipeline_first_audio_ready', { storyId: this.storyId, timestamp: this.firstAudioReadyTime, prepareDuration });
    }
    onFirstAudioPlayed(time) {
        if (this.firstAudioPlayedTime > 0)
            return;
        this.firstAudioPlayedTime = time;
        const playLatency = this.firstAudioReadyTime > 0
            ? time - this.firstAudioReadyTime
            : 0;
        logger_1.logger.logUserAction('story_pipeline_first_audio_played', {
            storyId: this.storyId,
            timestamp: time,
            playLatency
        });
    }
    onTtsStart(index) {
        if (this.ttsTimings.some(t => t.index === index))
            return;
        const now = Date.now();
        this.ttsTimings.push({ index, start: now, end: 0 });
        logger_1.logger.logUserAction('story_pipeline_tts_start', { storyId: this.storyId, index, timestamp: now, ttsCount: this.ttsTimings.length });
    }
    onTtsComplete(index) {
        const timing = this.ttsTimings.find(t => t.index === index && t.end === 0);
        if (timing) {
            timing.end = Date.now();
            logger_1.logger.logUserAction('story_pipeline_tts_complete', { storyId: this.storyId, index, duration: timing.end - timing.start, completedAt: timing.end });
        }
    }
    onTtsWaitStart() {
        if (this.ttsWaitStartTime > 0)
            return; // 已在等待中
        this.ttsWaitStartTime = Date.now();
        logger_1.logger.logUserAction('story_pipeline_tts_wait_start', {
            storyId: this.storyId,
            timestamp: this.ttsWaitStartTime
        });
    }
    onTtsWaitEnd() {
        if (this.ttsWaitStartTime <= 0)
            return;
        const waitDuration = Date.now() - this.ttsWaitStartTime;
        if (waitDuration > this.ttsWaitMax) {
            this.ttsWaitMax = waitDuration;
        }
        logger_1.logger.logUserAction('story_pipeline_tts_wait_end', {
            storyId: this.storyId,
            waitDuration,
            timestamp: Date.now()
        });
        this.ttsWaitStartTime = 0;
    }
    onComplete(paragraphCount, llmTextLength) {
        this.llmEndTime = Date.now();
        this.paragraphCount = paragraphCount;
        this.llmTextLength = llmTextLength;
        const llmDuration = this.llmEndTime - this.llmStartTime;
        logger_1.logger.logUserAction('story_pipeline_complete', { storyId: this.storyId, paragraphCount, llmTextLength, llmDuration });
    }
    onError(error) {
        if (this.error)
            return;
        this.error = error;
        this.llmEndTime = Date.now();
        logger_1.logger.logUserAction('story_pipeline_error', { storyId: this.storyId, error, timestamp: Date.now() });
    }
    onAbandoned(reason) {
        if (this.flushed)
            return;
        if (!this.error) {
            this.error = `pipeline_abandoned: ${reason}`;
        }
        this.flush();
    }
    compute() {
        const ttsParagraphDetails = this.ttsTimings
            .filter(t => t.end > 0)
            .map(t => ({
            index: t.index,
            duration: t.end - t.start,
            completedAt: t.end
        }));
        const llmParagraphDetails = this.llmParagraphTimings
            .sort((a, b) => a.index - b.index)
            .map((t, i, arr) => {
            const prevEnd = i === 0 ? this.llmStartTime : arr[i - 1].arrivedAt;
            return {
                index: t.index,
                duration: t.arrivedAt - prevEnd,
                arrivedAt: t.arrivedAt
            };
        });
        return {
            storyId: this.storyId,
            preState: 'recording',
            postState: this.error ? 'idle' : 'playing',
            releaseTimestamp: this.releaseTime,
            audioDuration: this.releaseTime - this.recordStartTime,
            asrText: this.asrText,
            asrDuration: this.asrEndTime > 0 && this.releaseTime > 0
                ? this.asrEndTime - this.releaseTime
                : 0,
            llmDuration: this.llmEndTime > 0 ? this.llmEndTime - this.llmStartTime : 0,
            llmTextLength: this.llmTextLength,
            llmParagraphDetails,
            paragraphCount: this.paragraphCount,
            ttsTotalDuration: ttsParagraphDetails.reduce((sum, t) => sum + t.duration, 0),
            ttsParagraphDetails,
            ttsWaitMax: this.ttsWaitMax,
            prepareDuration: this.firstAudioReadyTime > 0 ? this.firstAudioReadyTime - this.releaseTime : 0,
            playLatencyDuration: this.firstAudioPlayedTime > 0
                ? this.firstAudioPlayedTime - this.firstAudioReadyTime
                : 0,
            success: !this.error,
            error: this.error || undefined
        };
    }
    flush() {
        if (this.flushed)
            return;
        this.flushed = true;
        if (this.asrText === '' && !this.error)
            return;
        const data = this.compute();
        logger_1.logger.logUserAction('story_pipeline', data);
        logger_1.logger.flush();
        logger_1.logger.info('StoryPipeline', 'PipelineLogUploaded', { byteLength: JSON.stringify(data).length });
    }
}
exports.StoryPipelineTracker = StoryPipelineTracker;
