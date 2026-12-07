"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StorySession = void 0;
/**
 * StorySession = 单故事容器，绑定 Generator→Player→AudioQueue 三段管线
 *
 * 职责:
 *   1. 驱动故事生成流程: LLM 生成段落 → TTS 合成音频 → AudioQueue 播放
 *   2. 管理会话状态机 (Idle→Generating→Playing→Paused→Complete/Error)
 *   3. 段落到达时协调 Generator/Player/AudioQueue 的衔接
 *   4. 暂停/恢复/销毁时正确清理管线资源
 *
 * 禁止:
 *   - 不得创建 ASR 服务或管理录音
 *   - 不得检查配额（由 StorySessionManager 在创建前完成）
 *   - 不得解析音色配置（由 StorySessionManager 完成）
 *   - 不得管理 wx.BackgroundAudioManager 生命周期（由 AudioQueueManager 管理）
 *
 * 协作方:
 *   - StoryGenerator → 持有，驱动 LLM 段落生成
 *   - StoryPlayer → 持有，驱动 TTS 合成
 *   - AudioQueueManager → 持有引用，驱动顺序播放
 *   - StorySessionManager → 被它创建和销毁
 */
const logger_js_1 = require("../utils/logger.js");
const story_generator_1 = require("./story.generator");
const audioQueue_service_1 = require("./audioQueue.service");
const story_status_js_1 = require("./story.status.js");
const cache_manager_1 = require("./cache-manager");
const story_types_js_1 = require("./story.types.js");
const story_player_1 = require("./story-player");
const synthesizer_1 = require("./tts/synthesizer");
const queue_1 = require("./tts/queue");
const factory_1 = require("./tts/factory");
const api_key_1 = require("./api-key");
const voice_role_config_1 = require("./voice-role.config");
const story_session_side_effects_1 = require("./story-session-side-effects");
class StorySession {
    constructor(config) {
        this.status = story_types_js_1.MakeStoryStatus.Idle;
        this.muted = false;
        this.destroyed = false;
        this.pendingParagraphs = [];
        this.playIndex = -1;
        this.firstAudioStarted = false;
        this.lastState = 'init';
        this.playbackSpeed = 1.0;
        this.pipelineTracker = config.pipelineTracker;
        this.storyId = config.storyId || 'story_' + Date.now();
        this.type = config.type || 'maked';
        this.sharedData = config.sharedData;
        logger_js_1.logger.info('StorySession', 'created', { storyId: this.storyId, type: this.type, hasSharedData: !!this.sharedData, hasLlmConfig: !!config.llmConfig, playbackSpeed: config.playbackSpeed });
        this.callbacks = config.callbacks;
        this.openid = config.openid;
        this.token = config.token;
        this.prompt = config.prompt || '';
        this.playbackSpeed = config.playbackSpeed ?? 1.0;
        this.storyGenerator = this.buildStoryGenerator(config);
        this.audioManager = new audioQueue_service_1.AudioQueueManager({
            onFirstAudioReady: () => {
                this.status = story_types_js_1.MakeStoryStatus.Playing;
                this.pipelineTracker?.onFirstAudioReady();
                this.mutedCallback(() => this.callbacks.onFirstAudioReady?.());
            },
            onFirstAudioPlayed: (timestamp) => {
                this.pipelineTracker?.onFirstAudioPlayed(timestamp);
            },
            onPlayStart: (index, text) => {
                this.playIndex = index;
                logger_js_1.logger.info('StorySession', 'PlayStart_TriggerPreload', { index, nextIndex: index + 1, storyId: this.storyId });
                this.mutedCallback(() => this.callbacks.onPlayStart?.(text));
                this.preloadNextParagraph(index + 1);
            },
            onPlayComplete: (i) => this.mutedCallback(() => this.callbacks.onPlayComplete?.(i)),
            onTimeUpdate: (currentTime, duration) => {
                this.mutedCallback(() => this.callbacks.onTimeUpdate?.(currentTime, duration));
            },
            onAllComplete: () => {
                this.status = story_types_js_1.MakeStoryStatus.Complete;
                const history = cache_manager_1.CacheManager.getHistoryFromStorage();
                const keepStoryIds = history.map((h) => h.storyId).filter(Boolean);
                cache_manager_1.CacheManager.cleanAllCache(keepStoryIds);
                this.mutedCallback(() => this.callbacks.onAllComplete?.());
            },
            onPlayWaiting: (_currentIndex, _total) => {
                this.pipelineTracker?.onTtsWaitStart();
            },
            onAudioReady: (_index) => {
                this.pipelineTracker?.onTtsWaitEnd();
            },
            onError: (error, index) => this.handleAudioQueueError(error, index)
        });
        this.audioManager.setStoryId(this.storyId);
        this.player = this.buildStoryPlayer(config);
    }
    buildStoryGenerator(config) {
        const generator = new story_generator_1.StoryGenerator({
            onParagraph: (para, i) => this.handleParagraph(para, i),
            onComplete: (result) => this.handleStoryComplete(result),
            onError: (err) => this.handleError(err)
        });
        if (config.llmConfig) {
            generator.setLLMConfig(config.llmConfig);
        }
        return generator;
    }
    buildStoryPlayer(config) {
        const initialVoice = config.voice || voice_role_config_1.DEFAULT_VOICE_ID;
        const initialProvider = (0, factory_1.createTTSProvider)({ provider: config.customVoiceUri ? 'api' : 'cloud', voice: initialVoice, customVoiceUri: config.customVoiceUri }, (0, story_player_1.defaultFactoryContext)());
        const synthesizer = new synthesizer_1.TtsSynthesizer(initialProvider);
        const ttsQueue = new queue_1.TtsQueue(synthesizer, {}, 3);
        return new story_player_1.StoryPlayer({
            synthesizer,
            audioQueue: this.audioManager,
            ttsQueue,
            initialVoice,
            initialCustomVoiceUri: config.customVoiceUri,
            getApiKey: async (p) => p === 'siliconflow' ? ((0, api_key_1.getCachedApiKey)('siliconflow') || await (0, api_key_1.preloadApiKey)('siliconflow')) : null,
            storyId: this.storyId,
            createProvider: factory_1.createTTSProvider,
            onParagraphAudioReady: (index, url) => {
                if (this.destroyed)
                    return;
                this.pipelineTracker?.onTtsComplete(index);
                logger_js_1.logger.info('StorySession', 'onParagraphAudioReady', { storyId: this.storyId, index, urlLength: url.length });
                this.mutedCallback(() => this.callbacks.onAudioReady?.(url, index));
            },
            onParagraphAudioError: (index, error) => {
                if (this.destroyed)
                    return;
                if (error && error !== 'cancelled' && error !== 'replaced' && error !== 'skipped_duplicate') {
                    logger_js_1.logger.warn('StorySession', 'TTS error after retries', { storyId: this.storyId, index, error });
                    this.handleError('语音合成出错，请稍后重试');
                }
            }
        });
    }
    buildAudioCallbacks() {
        return {
            onFirstAudioReady: () => this.handleFirstAudioReady(),
            onFirstAudioPlayed: (ts) => this.pipelineTracker?.onFirstAudioPlayed(ts),
            onPlayStart: (index, text) => this.handlePlayStart(index, text),
            onPlayComplete: (i) => { logger_js_1.logger.info('StorySession', 'onPlayComplete', { storyId: this.storyId, index: i }); this.mutedCallback(() => this.callbacks.onPlayComplete?.(i)); },
            onTimeUpdate: (ct, dur) => this.mutedCallback(() => this.callbacks.onTimeUpdate?.(ct, dur)),
            onAllComplete: () => this.handleAllComplete(),
            onPlayWaiting: () => this.pipelineTracker?.onTtsWaitStart(),
            onAudioReady: () => this.pipelineTracker?.onTtsWaitEnd(),
            onError: (error, index) => this.handleAudioQueueError(error, index)
        };
    }
    handleFirstAudioReady() {
        const prevStatus = this.status;
        this.status = story_types_js_1.MakeStoryStatus.Playing;
        logger_js_1.logger.info('StorySession', 'handleFirstAudioReady', { storyId: this.storyId, muted: this.muted, playIndex: this.playIndex, prevStatus, newStatus: this.status });
        this.pipelineTracker?.onFirstAudioReady();
        this.mutedCallback(() => this.callbacks.onFirstAudioReady?.());
    }
    handlePlayStart(index, text) {
        this.playIndex = index;
        logger_js_1.logger.info('StorySession', 'handlePlayStart', { index, storyId: this.storyId, muted: this.muted });
        this.mutedCallback(() => this.callbacks.onPlayStart?.(text));
        this.preloadNextParagraph(index + 1);
    }
    handleAllComplete() {
        const prevStatus = this.status;
        this.status = story_types_js_1.MakeStoryStatus.Complete;
        const history = cache_manager_1.CacheManager.getHistoryFromStorage();
        const keepStoryIds = history.map((h) => h.storyId).filter(Boolean);
        cache_manager_1.CacheManager.cleanAllCache(keepStoryIds);
        logger_js_1.logger.info('StorySession', 'handleAllComplete', { storyId: this.storyId, prevStatus, newStatus: this.status });
        this.mutedCallback(() => this.callbacks.onAllComplete?.());
    }
    getStatus() {
        return this.status;
    }
    getAudioUrls() {
        return this.audioManager.getAllAudioUrls();
    }
    mutedCallback(fn) {
        if (!this.muted) {
            fn();
        }
    }
    pause(forceStop = false) {
        const prevStatus = this.status;
        logger_js_1.logger.info('StorySession', 'pause', { storyId: this.storyId, status: prevStatus, muted: this.muted, forceStop });
        this.muted = true;
        this.status = story_types_js_1.MakeStoryStatus.Paused;
        this.audioManager.pause();
    }
    resume() {
        const prevStatus = this.status;
        logger_js_1.logger.info('StorySession', 'resume', { storyId: this.storyId, status: prevStatus, muted: this.muted });
        this.muted = false;
        this.status = story_types_js_1.MakeStoryStatus.Playing;
        this.audioManager.resume();
        logger_js_1.logger.debug('StorySession', 'resume_StateChanged', { storyId: this.storyId, prevStatus, newStatus: this.status });
    }
    destroy() {
        if (this.destroyed)
            return;
        this.destroyed = true;
        const prevStatus = this.status;
        logger_js_1.logger.info('StorySession', 'destroy', { storyId: this.storyId, status: prevStatus, playIndex: this.playIndex, muted: this.muted, destroyed: this.destroyed });
        this.muted = true;
        this.pipelineTracker?.onAbandoned('replaced');
        this.pipelineTracker = undefined;
        this.storyGenerator.abort();
        this.player.destroy();
        try {
            this.audioManager.destroy();
        }
        catch (e) {
            logger_js_1.logger.error('StorySession', 'audioManager.destroy failed', e, { storyId: this.storyId });
        }
        this.pendingParagraphs = [];
        cache_manager_1.CacheManager.cleanAllCache([this.storyId]);
    }
    startGeneration(text) {
        const prevStatus = this.status;
        this.status = story_types_js_1.MakeStoryStatus.Generating;
        const prev = this.lastState;
        this.lastState = story_status_js_1.StoryStatus.Start;
        story_status_js_1.StatusLogger.story(prev, story_status_js_1.StoryStatus.Start, 'startGeneration()');
        logger_js_1.logger.info('StorySession', 'startGeneration', { storyId: this.storyId, textLength: text.length, prevStatus, newStatus: this.status });
        this.storyGenerator.generate(text, this.storyId);
    }
    playStory(audioUrls, paragraphs) {
        this.audioManager.loadStory(audioUrls, paragraphs);
        this.audioManager.start();
        this.status = story_types_js_1.MakeStoryStatus.Playing;
    }
    updateSpeed(speed) {
        this.playbackSpeed = speed;
        this.audioManager.setPlaybackSpeed(speed);
        logger_js_1.logger.debug('StorySession', 'UpdateSpeed', { speed, storyId: this.storyId });
    }
    updateBgmRatio(ratio) {
        this.audioManager.setBgmVolume(ratio / 100);
    }
    /**
     * 运行时切角色 (session-manager.applyVoiceConfig 调用)
     * 透调 player.applyVoiceConfig, 由 player 完成"暂停 + 换 provider + 重派发"
     */
    applyVoiceConfig(voice, customVoiceUri) {
        this.player.applyVoiceConfig(voice, customVoiceUri);
    }
    isIgnorableError(error) {
        const msg = error?.errMsg || error?.message;
        return msg === 'cancelled' || msg === 'replaced' || msg === 'skipped_duplicate';
    }
    delayForAttempt(attempt) {
        return 3000 * (attempt + 1);
    }
    async preloadOneWithRetry(paragraph, index, maxRetries = 2) {
        let lastError = null;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                const url = await this.player.preloadOne(paragraph, index);
                logger_js_1.logger.info('StorySession', 'TTS preload success', { storyId: this.storyId, index, attempt: attempt + 1 });
                return url;
            }
            catch (error) {
                lastError = error;
                if (this.isIgnorableError(error)) {
                    throw error;
                }
                if (attempt < maxRetries - 1) {
                    const delay = this.delayForAttempt(attempt);
                    logger_js_1.logger.warn('StorySession', 'TTS failed, retrying', { storyId: this.storyId, index, attempt: attempt + 1, delay, error: error.message, textLength: paragraph.length, openid: this.openid ? this.openid.substring(0, 8) + '...' : 'missing' });
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }
        throw lastError;
    }
    shouldPreload(index) {
        const diff = index - this.playIndex;
        if (diff > 3) {
            logger_js_1.logger.info('StorySession', 'PreloadNextParagraph_SkippedAhead', { index, playIndex: this.playIndex, diff, storyId: this.storyId });
            return false;
        }
        return true;
    }
    preloadNextParagraph(index) {
        const text = this.audioManager.getItemText(index);
        if (!text) {
            logger_js_1.logger.info('StorySession', 'PreloadNextParagraph_NoText', { index, storyId: this.storyId });
            return;
        }
        if (!this.shouldPreload(index))
            return;
        logger_js_1.logger.info('StorySession', 'PreloadNextParagraph', { index, textLength: text.length, storyId: this.storyId });
        this.pipelineTracker?.onTtsStart(index);
        this.dispatchPreload(index, text);
    }
    dispatchPreload(index, paragraph, errorMessage) {
        logger_js_1.logger.info('StorySession', 'dispatchPreload', { index, textLength: paragraph.length, storyId: this.storyId });
        this.preloadOneWithRetry(paragraph, index)
            .then((url) => {
            if (this.destroyed)
                return;
            logger_js_1.logger.info('StorySession', 'Preload_Complete', { index, storyId: this.storyId, urlLength: url.length });
        })
            .catch((e) => {
            if (this.isIgnorableError(e))
                return;
            logger_js_1.logger.warn('StorySession', 'TTS preload failed after retries', { storyId: this.storyId, index, error: e.message, openid: this.openid ? this.openid.substring(0, 8) + '...' : 'missing' });
            if (errorMessage) {
                this.handleError(errorMessage);
            }
        });
    }
    isIgnored(paragraph) {
        return paragraph === '[IGNORE]' || paragraph.startsWith('[IGNORE]');
    }
    handleParagraph(paragraph, index) {
        if (this.destroyed) {
            logger_js_1.logger.info('StorySession', 'Paragraph_Ignored_Destroyed', { index, storyId: this.storyId });
            return;
        }
        logger_js_1.logger.info('StorySession', 'Paragraph_Received', { index, status: this.status, text: paragraph.substring(0, 20), storyId: this.storyId });
        if (this.isIgnored(paragraph)) {
            this.handleIgnoredParagraph(paragraph, index);
            return;
        }
        this.pendingParagraphs[index] = paragraph;
        this.audioManager.addItem(index, paragraph);
        this.pipelineTracker?.onLlmParagraphArrived(index);
        logger_js_1.logger.info('StorySession', 'paragraph generated', { storyId: this.storyId, index, textLength: paragraph.length });
        const prev = this.lastState;
        this.lastState = story_status_js_1.StoryStatus.Paragraph;
        story_status_js_1.StatusLogger.story(prev, story_status_js_1.StoryStatus.Paragraph, 'onParagraph()', index);
        if (index === 0) {
            this.startFirstParagraphPreload(paragraph, index);
        }
        else {
            this.scheduleParagraphPreload(index);
        }
    }
    handleIgnoredParagraph(paragraph, index) {
        logger_js_1.logger.warn('StorySession', 'ignored_input', new Error(`LLM returned IGNORE: ${paragraph}`), { storyId: this.storyId, index });
        this.pipelineTracker?.onError('ignored_input');
        this.pipelineTracker?.flush();
        this.storyGenerator.abort();
        this.status = story_types_js_1.MakeStoryStatus.Error;
        this.mutedCallback(() => this.callbacks.onIgnoredInput?.(paragraph));
    }
    startFirstParagraphPreload(paragraph, index) {
        (0, story_session_side_effects_1.saveStoryToHistory)(this.storyId, this.pendingParagraphs);
        (0, story_session_side_effects_1.consumeStoryQuota)(this.storyId, this.prompt);
        this.firstAudioStarted = true;
        this.pipelineTracker?.onTtsStart(index);
        this.dispatchPreload(index, paragraph, '语音合成出错，请稍后重试');
    }
    scheduleParagraphPreload(index) {
        if (this.status === story_types_js_1.MakeStoryStatus.Playing || this.status === story_types_js_1.MakeStoryStatus.Generating) {
            this.preloadNextParagraph(index);
        }
    }
    handleStoryComplete(result) {
        if (this.destroyed) {
            logger_js_1.logger.info('StorySession', 'StoryComplete_Ignored_Destroyed', { storyId: this.storyId });
            return;
        }
        const audioUrls = this.audioManager.getAllAudioUrls();
        const title = result.title || '精彩故事';
        const paragraphs = this.pendingParagraphs.filter(p => p);
        logger_js_1.logger.info('StorySession', 'story complete', { storyId: this.storyId, title, paragraphCount: paragraphs.length, audioCount: audioUrls.length });
        const prev = this.lastState;
        this.lastState = story_status_js_1.StoryStatus.Complete;
        story_status_js_1.StatusLogger.story(prev, story_status_js_1.StoryStatus.Complete, 'onStoryComplete()');
        this.pipelineTracker?.onComplete(paragraphs.length, result.text?.length || 0);
        this.pipelineTracker?.flush();
        cache_manager_1.CacheManager.updateStoryInHistory(this.storyId, { audioUrls, status: 'completed' });
        this.mutedCallback(() => this.callbacks.onStoryComplete?.(title, audioUrls, this.storyId, paragraphs));
        this.pendingParagraphs = [];
        this.audioManager.markGenerationComplete();
    }
    handleError(error) {
        if (this.status === story_types_js_1.MakeStoryStatus.Idle || this.destroyed || this.status === story_types_js_1.MakeStoryStatus.Error) {
            logger_js_1.logger.info('StorySession', 'handleError_Skipped', { storyId: this.storyId, status: this.status, destroyed: this.destroyed, error: error.substring(0, 30) });
            return;
        }
        const prevStatus = this.status;
        logger_js_1.logger.error('StorySession', 'error', new Error(error), {
            status: prevStatus,
            storyId: this.storyId,
            playIndex: this.playIndex
        });
        this.pipelineTracker?.onError(error);
        this.pipelineTracker?.flush();
        this.storyGenerator.abort();
        this.player.clearPending();
        this.audioManager.pause();
        this.status = story_types_js_1.MakeStoryStatus.Error;
        logger_js_1.logger.info('StorySession', 'handleError_StateChanged', { storyId: this.storyId, prevStatus, newStatus: this.status });
        this.mutedCallback(() => this.callbacks.onError?.(error));
        cache_manager_1.CacheManager.cleanAllCache([this.storyId]);
    }
    handleAudioQueueError(error, index) {
        if (this.isIgnorableError(error)) {
            logger_js_1.logger.info('StorySession', 'AudioQueueError_Ignorable', { storyId: this.storyId, index, error: error?.errMsg || error?.message || error });
            return;
        }
        const message = error?.errMsg || error?.message || JSON.stringify(error) || 'Unknown error';
        logger_js_1.logger.error('StorySession', 'AudioQueueError', new Error(message), { storyId: this.storyId, index });
        this.handleError('播放出错：' + message);
    }
}
exports.StorySession = StorySession;
