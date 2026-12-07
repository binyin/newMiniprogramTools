"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StorySessionManager = void 0;
exports.resolveVoiceConfig = resolveVoiceConfig;
/**
 * StorySessionManager = 顶层编排器，管理单个活跃故事会话完整生命周期
 *
 * 职责:
 *   1. 管理 ASR 预热、LLM 配置预热、TTS 预热
 *   2. 接收语音/文本输入，创建 StorySession 并驱动其生命周期
 *   3. 会话切换时销毁旧会话、创建新会话
 *   4. 播放状态从 activeSession 派生 (getIsPlaying/getPlayingStoryId),无冗余字段
 *   5. 配额校验与消耗 (通过 EntitlementService)
 *
 * 禁止:
 *   - 不得直接管理音频播放（委托 StorySession）
 *   - 不得直接执行流式 LLM（委托 StorySession → StoryGenerator）
 *   - 不得直接执行 TTS 合成（委托 StorySession → StoryPlayer）
 *   - 不得持久化故事历史（委托 CacheManager / 副作用）
 *   - 不得同时持有多个活跃会话
 *
 * 协作方:
 *   - AsrService → 管理录音与语音识别
 *   - StorySession → 创建并管理单故事容器
 *   - MakeStoryController → 被它调用，透传 Page 层指令
 *   - EntitlementService → 调用它做配额校验/消耗
 *   - StoryPipelineTracker → 注入管线追踪器（被动观察）
 */
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
const messages_1 = require("../utils/messages");
const asr_service_1 = require("./asr.service");
const story_session_1 = require("./story-session");
const story_types_js_1 = require("./story.types.js");
const cache_manager_1 = require("./cache-manager");
const api_key_1 = require("./api-key");
const cloud_recovery_js_1 = require("../utils/cloud-recovery.js");
const story_pipeline_tracker_1 = require("./story-pipeline-tracker");
const voice_role_config_1 = require("./voice-role.config");
const custom_voice_service_1 = require("./custom-voice.service");
const factory_1 = require("./tts/factory");
const synthesizer_1 = require("./tts/synthesizer");
const story_player_1 = require("./story-player");
const WARMUP_TEXT = '。';
class StorySessionManager {
    constructor(callbacks) {
        this.activeSession = null;
        this.isPreloaded = false;
        this.llmConfig = null;
        this.openid = '';
        this.token = '';
        this.pipelineTracker = null;
        this.currentStoryId = null;
        this.quotaExplicitlyDenied = false;
        this.warmupTtsPromise = null;
        this.callbacks = callbacks;
        cache_manager_1.CacheManager.initCacheDirs();
        this.asrService = new asr_service_1.AsrService({
            onTextUpdate: (text) => this.callbacks.onTextUpdate?.(text),
            onChunkComplete: (text, isFinal) => this.handleAsrResult(text, isFinal),
            onError: (err) => this.handleAsrError(err),
            onTimeout: () => {
                logger_js_1.logger.warn('SessionManager', 'RecordingTimeout', new Error(`语音识别超时 ${this.asrService['config']?.maxDuration}ms`), { status: this.getStatus() });
                this.callbacks.onError?.(messages_1.Messages.recording.timeout);
            }
        });
    }
    async preload(openid, token) {
        if (this.isPreloaded)
            return;
        this.isPreloaded = true;
        this.openid = openid;
        this.token = token;
        const preloadStart = Date.now();
        logger_js_1.logger.info('SessionManager', 'PreloadStart', { timestamp: preloadStart });
        this.warmupTts();
        await Promise.all([
            this.asrService.preload(openid, token).catch((e) => {
                logger_js_1.logger.error('SessionManager', 'ASR preload failed', e);
            }),
            this.preloadLlmConfig().catch((e) => {
                logger_js_1.logger.error('SessionManager', 'LLM config preload failed', e);
            })
        ]);
        if (this.llmConfig && this.llmConfig.provider !== 'tencent') {
            await (0, api_key_1.preloadApiKey)(this.llmConfig.provider).catch((e) => {
                logger_js_1.logger.error('SessionManager', 'ApiKey preload failed', { error: e?.message });
            });
        }
        logger_js_1.logger.info('SessionManager', 'PreloadDone', { duration: Date.now() - preloadStart });
    }
    async preloadLlmConfig() {
        try {
            const res = await (0, cloud_recovery_js_1.callWithRecovery)('getConfig', {
                keys: ['llm_base_url', 'llm_model', 'llm_provider', 'system_prompt', 'max_story_length', 'paragraph_length']
            });
            const result = res.result || {};
            if (result.code === 0 && result.config) {
                const cfg = result.config;
                this.llmConfig = {
                    baseUrl: cfg.llm_base_url,
                    model: cfg.llm_model,
                    provider: cfg.llm_provider,
                    maxTokens: cfg.max_story_length,
                    systemPrompt: cfg.system_prompt || '',
                    paragraphLength: cfg.paragraph_length
                };
            }
            else {
                logger_js_1.logger.error('SessionManager', 'LLM config preload failed', new Error('bad config'), { code: result.code });
            }
        }
        catch (e) {
            logger_js_1.logger.error('SessionManager', 'LLM config preload failed', e);
        }
    }
    getStatus() {
        return this.activeSession?.getStatus() ?? story_types_js_1.MakeStoryStatus.Idle;
    }
    getAudioUrls() {
        return this.activeSession?.getAudioUrls() || [];
    }
    getIsPlaying() {
        return this.activeSession?.getStatus() === story_types_js_1.MakeStoryStatus.Playing;
    }
    getPlayingStoryId() {
        return this.activeSession?.storyId ?? null;
    }
    getActiveSession() {
        return this.activeSession;
    }
    updateCallbacks(callbacks) {
        this.callbacks = callbacks;
    }
    updateSpeed(speed) {
        this.activeSession?.updateSpeed(speed);
    }
    updateBgmRatio(ratio) {
        this.activeSession?.updateBgmRatio(ratio);
    }
    async startRecording(openid, token) {
        const status = this.getStatus();
        if (status === story_types_js_1.MakeStoryStatus.Recording) {
            logger_js_1.logger.info('SessionManager', 'StartRecording_Skipped', { status });
            return;
        }
        logger_js_1.logger.info('SessionManager', 'StartRecording', { status, hasEntitlement: !!state_js_1.state.entitlement, isPreloaded: this.isPreloaded });
        if (!this.isPreloaded) {
            const oid = openid || this.openid;
            const tok = token || this.token;
            if (oid && tok) {
                logger_js_1.logger.info('SessionManager', 'LazyPreloadTriggered', {});
                this.preload(oid, tok).catch((e) => {
                    logger_js_1.logger.error('SessionManager', 'LazyPreloadFailed', e);
                });
            }
            else {
                logger_js_1.logger.error('SessionManager', 'LazyPreloadSkipped_NoCredentials', new Error('Missing openid/token for lazy preload'));
            }
        }
        this.quotaExplicitlyDenied = false;
        const entitlement = state_js_1.state.entitlement;
        if (entitlement) {
            const check = entitlement.canRecord();
            logger_js_1.logger.info('SessionManager', 'CanRecordCheck', { allowed: check.allowed, reason: check.reason });
            if (!check.allowed) {
                logger_js_1.logger.warn('SessionManager', 'StartRecording_TokenExpired', new Error('token expired'), { reason: check.reason });
                this.callbacks.onError?.(messages_1.Messages.entitlement.tokenExpired);
                return;
            }
            logger_js_1.logger.info('SessionManager', 'StartRecording_LaunchQuotaCheck', {});
            this.runQuotaCheck(entitlement).then(result => {
                logger_js_1.logger.info('SessionManager', 'QuotaCheckResult', { allowed: result.allowed, reason: result.reason });
                if (!result.allowed && result.reason !== 'timeout' && result.reason !== 'checkFailed') {
                    logger_js_1.logger.info('SessionManager', 'QuotaExplicitlyDenied', { reason: result.reason });
                    this.quotaExplicitlyDenied = true;
                }
            }).catch(() => { });
        }
        else {
            logger_js_1.logger.info('SessionManager', 'StartRecording_NoEntitlement', {});
        }
        // 有旧 session 时：先强制停止音频，再触发 UI 清零，再销毁 session
        // 不仅 pause，必须 destroy：避免 ASR 失败后 session 孤立在内存
        if (this.activeSession) {
            const pauseStatus = this.activeSession.getStatus();
            const oldStoryId = this.activeSession.storyId;
            logger_js_1.logger.info('SessionManager', 'StartRecording_InterruptSession', {
                status: pauseStatus,
                storyId: oldStoryId
            });
            this.activeSession.pause(true); // 先强制停止底层音频，防止 destroy 过程中有残余音频播放
            this.callbacks.onStoryInterrupted?.(); // 立即清零 UI（文字、进度、isPlaying）
            try {
                this.activeSession.destroy();
            }
            catch (e) {
                logger_js_1.logger.error('SessionManager', 'StartRecording_DestroyFailed', e, { storyId: oldStoryId });
            }
            this.activeSession = null;
            logger_js_1.logger.info('SessionManager', 'StartRecording_OldSessionDestroyed', { storyId: oldStoryId });
        }
        else {
            logger_js_1.logger.info('SessionManager', 'StartRecording_NoActiveSession', { status });
        }
        const storyId = 'story_' + Date.now();
        this.currentStoryId = storyId;
        this.pipelineTracker = new story_pipeline_tracker_1.StoryPipelineTracker(storyId);
        this.pipelineTracker.onRecordStart();
        this.asrService.startRecording();
        this.warmupTts();
    }
    async runQuotaCheck(entitlement) {
        const quotaCheck = entitlement.checkQuota(this.openid, this.token);
        const timeout = new Promise((resolve) => {
            setTimeout(() => resolve({ allowed: false, reason: 'timeout' }), 8000);
        });
        return Promise.race([quotaCheck, timeout]);
    }
    warmupTts() {
        if (this.warmupTtsPromise)
            return this.warmupTtsPromise;
        this.warmupTtsPromise = this.doWarmupTts()
            .finally(() => { this.warmupTtsPromise = null; });
        return this.warmupTtsPromise;
    }
    async doWarmupTts() {
        const selectedRoleId = wx.getStorageSync('selectedRoleId') || voice_role_config_1.DEFAULT_ROLE_ID;
        if (selectedRoleId.startsWith('custom_')) {
            await this.warmupSiliconflowTts(selectedRoleId);
            return;
        }
        await this.warmupEdgeTts();
    }
    async warmupEdgeTts() {
        await (0, cloud_recovery_js_1.callWithRecovery)('edge-tts-proxy', { text: '', openid: this.openid, token: this.token })
            .catch(() => logger_js_1.logger.info('SessionManager', 'EdgeTTS warmup ignored'));
    }
    async warmupSiliconflowTts(roleId) {
        await (0, api_key_1.preloadApiKey)('siliconflow').catch((e) => {
            logger_js_1.logger.error('SessionManager', 'SiliconFlow ApiKey preload failed', { error: e?.message });
        });
        if (!(0, api_key_1.getCachedApiKey)('siliconflow')) {
            logger_js_1.logger.warn('SessionManager', 'SiliconFlow warmup skipped: no api key');
            return;
        }
        const voiceUri = await (0, custom_voice_service_1.getVoiceUriByRoleId)(roleId);
        if (!voiceUri) {
            logger_js_1.logger.warn('SessionManager', 'SiliconFlow warmup skipped: no voice uri', { roleId });
            return;
        }
        const provider = (0, factory_1.createTTSProvider)({ provider: 'api', voice: voiceUri, customVoiceUri: voiceUri }, (0, story_player_1.defaultFactoryContext)());
        await new synthesizer_1.TtsSynthesizer(provider).synthesize(WARMUP_TEXT, voiceUri, 1.0)
            .then(() => logger_js_1.logger.info('SessionManager', 'SiliconFlow warmup success', { roleId }))
            .catch((e) => logger_js_1.logger.info('SessionManager', 'SiliconFlow warmup ignored', { error: e?.message, roleId }));
    }
    async stopRecording() {
        logger_js_1.logger.info('SessionManager', 'StopRecording', { status: this.getStatus(), storyId: this.currentStoryId });
        this.pipelineTracker?.onRecordEnd();
        this.asrService.stopRecording('MANUAL');
    }
    async cancelRecording() {
        logger_js_1.logger.info('SessionManager', 'CancelRecording', { status: this.getStatus() });
        if (this.pipelineTracker) {
            this.pipelineTracker.onAbandoned('user_cancelled');
            this.pipelineTracker = null;
            this.currentStoryId = null;
        }
        this.asrService.cancelRecording();
    }
    async handleAsrResult(text, isFinal) {
        if (!isFinal)
            return;
        const textLen = text ? text.trim().length : 0;
        logger_js_1.logger.info('SessionManager', 'HandleAsrResult', { textLength: textLen, isFinal, textPreview: text?.substring(0, 30), hasActiveSession: !!this.activeSession, quotaExplicitlyDenied: this.quotaExplicitlyDenied, storyId: this.currentStoryId });
        this.callbacks.onAsrFinalResult?.(text);
        if (this.quotaExplicitlyDenied) {
            logger_js_1.logger.warn('SessionManager', 'HandleAsrResult_BlockedByQuota', new Error('额度已用完'), { textLen });
            this.pipelineTracker = null;
            this.currentStoryId = null;
            this.callbacks.onError?.(messages_1.Messages.entitlement.quotaExhausted);
            return;
        }
        if (textLen >= 7) {
            logger_js_1.logger.info('SessionManager', 'HandleAsrResult_Branch_ValidInput', { textLen, storyId: this.currentStoryId });
            // 【竞态防御】ASR识别成功，立即销毁旧管线，不留任何恢复可能
            if (this.activeSession) {
                const oldStoryId = this.activeSession['storyId'];
                const oldStatus = this.activeSession.getStatus();
                logger_js_1.logger.info('SessionManager', 'HandleAsrResult_DestroyOldSession', { oldStoryId, oldStatus, textPreview: text?.substring(0, 20) });
                this.callbacks.onStoryInterrupted?.();
                try {
                    this.activeSession.pause(true);
                    this.activeSession.destroy();
                }
                catch (e) {
                    logger_js_1.logger.error('SessionManager', 'HandleAsrResult destroy old session failed', e);
                }
                this.activeSession = null;
                logger_js_1.logger.info('SessionManager', 'HandleAsrResult_OldSessionDestroyed', { oldStoryId });
            }
            else {
                logger_js_1.logger.info('SessionManager', 'HandleAsrResult_NoOldSession', { textPreview: text?.substring(0, 20) });
            }
            await this.startSessionFromPrompt(text, 'asr');
        }
        else {
            logger_js_1.logger.info('SessionManager', 'HandleAsrResult_Branch_InvalidInput', { textLen, isZeroLen: textLen === 0, hasActiveSession: !!this.activeSession, storyId: this.currentStoryId });
            this.pipelineTracker = null;
            this.currentStoryId = null;
            this.onInvalidInput(text);
        }
    }
    async onValidInputInternal(text, customVoiceUriOverride, type, sharedData) {
        logger_js_1.logger.info('SessionManager', 'onValidInputInternal', { textLength: text.length, hasCustomVoiceUriOverride: !!customVoiceUriOverride, type, hasSharedData: !!sharedData, storyId: this.currentStoryId });
        // 第一行同步代码：立即销毁旧会话，堵住异步等待期间的诈尸时间窗
        if (this.activeSession) {
            const oldStoryId = this.activeSession['storyId'];
            const oldStatus = this.activeSession.getStatus();
            logger_js_1.logger.info('SessionManager', 'onValidInputInternal_DestroyOld', { oldStoryId, oldStatus, textLength: text.length });
            this.callbacks.onStoryInterrupted?.();
            try {
                this.activeSession.pause(true); // 先强制停止，清空底层音频缓冲
                this.activeSession.destroy(); // 再销毁会话
            }
            catch (e) {
                logger_js_1.logger.error('SessionManager', 'onValidInputInternal destroy failed', e, { textLength: text.length });
            }
            this.activeSession = null; // 立即置空，防止后续异步代码访问旧会话
            logger_js_1.logger.info('SessionManager', 'onValidInputInternal_OldDestroyed', { oldStoryId });
        }
        const wrappedCallbacks = {
            ...this.callbacks,
            onFirstAudioReady: () => {
                this.callbacks.onFirstAudioReady?.();
            },
            onAllComplete: () => {
                this.callbacks.onAllComplete?.();
            },
            onStoryInterrupted: () => {
                this.callbacks.onStoryInterrupted?.();
            },
            onIgnoredInput: () => {
                logger_js_1.logger.warn('SessionManager', 'ignored_input', new Error(`LLM returned IGNORE for input: ${text.substring(0, 20)}`), { textLength: text.length });
                this.activeSession?.destroy();
                this.activeSession = null;
                this.pipelineTracker = null;
                this.currentStoryId = null;
                this.callbacks.onError?.(messages_1.Messages.asr.notClear);
            }
        };
        let voiceConfig;
        if (customVoiceUriOverride) {
            voiceConfig = { provider: 'api', ttsVoiceId: 'custom', customVoiceUri: customVoiceUriOverride };
            logger_js_1.logger.info('SessionManager', 'ShareSessionStarting', { textLength: text.length, hasCustomVoiceUri: true });
        }
        else {
            const selectedRoleId = wx.getStorageSync('selectedRoleId') || voice_role_config_1.DEFAULT_ROLE_ID;
            const effectiveRoleId = selectedRoleId.startsWith('custom_')
                ? await this._resolveCustomVoiceRoleId(selectedRoleId)
                : selectedRoleId;
            voiceConfig = await resolveVoiceConfig(effectiveRoleId);
        }
        logger_js_1.logger.info('SessionManager', 'VoiceConfig_Resolved', {
            provider: voiceConfig.provider, ttsVoiceId: voiceConfig.ttsVoiceId,
            customVoiceUri: voiceConfig.customVoiceUri, fromShare: !!customVoiceUriOverride
        });
        const config = {
            callbacks: wrappedCallbacks,
            llmConfig: this.llmConfig,
            playbackSpeed: wx.getStorageSync('playbackSpeed') || 1.0,
            openid: this.openid,
            token: this.token,
            prompt: text,
            pipelineTracker: this.pipelineTracker || undefined,
            storyId: this.pipelineTracker?.getStoryId(),
            voice: voiceConfig.ttsVoiceId,
            customVoiceUri: voiceConfig.customVoiceUri,
            type,
            sharedData
        };
        this.activeSession = new story_session_1.StorySession(config);
        const newStoryId = config.storyId || 'unknown';
        logger_js_1.logger.info('SessionManager', 'NewSessionCreated', { storyId: newStoryId, textLength: text.length, voice: voiceConfig.ttsVoiceId });
        this.activeSession.startGeneration(text);
    }
    async startSessionFromPrompt(text, source, customVoiceUriOverride, type, sharedData) {
        logger_js_1.logger.info('SessionManager', 'StartSessionFromPrompt', { source, textLength: text.length, hasCustomVoiceUriOverride: !!customVoiceUriOverride, type, hasSharedData: !!sharedData, storyId: this.currentStoryId });
        this.markPipelineInput(source, text);
        this.saveLastPrompt(text, source);
        await this.onValidInputInternal(text, customVoiceUriOverride, type, sharedData);
    }
    markPipelineInput(source, text) {
        if (source === 'text') {
            const storyId = 'story_text_' + Date.now();
            this.currentStoryId = storyId;
            this.pipelineTracker = new story_pipeline_tracker_1.StoryPipelineTracker(storyId);
            this.pipelineTracker.onTextInput(text);
        }
        else {
            const storyId = 'story_' + Date.now();
            this.currentStoryId = storyId;
            this.pipelineTracker = new story_pipeline_tracker_1.StoryPipelineTracker(storyId);
            this.pipelineTracker.onAsrResult(text);
        }
        this.pipelineTracker.onLlmStart();
    }
    async makeStory(prompt, openid, token, options) {
        const text = (prompt || '').trim();
        const textLen = text.length;
        logger_js_1.logger.info('SessionManager', 'MakeStory', { textLen, source: 'text', hasCustomVoiceUri: !!options?.customVoiceUri, storyId: this.currentStoryId });
        if (textLen < 7) {
            logger_js_1.logger.warn('SessionManager', 'MakeStory_TooShort', textLen);
            this.callbacks.onError?.(messages_1.Messages.asr.tooShort);
            if (this.activeSession && this.activeSession.getStatus() === story_types_js_1.MakeStoryStatus.Paused) {
                this.activeSession.resume();
            }
            return;
        }
        // 这是一个单独的调用分支，不理会当前的录音状态
        // const status = this.getStatus()
        // if (status === MakeStoryStatus.Recording) {
        //   logger.warn('SessionManager', 'MakeStory_BlockedByRecording', new Error('recording in progress'), { textLen })
        //   this.callbacks.onError?.(Messages.recording.busy)
        //   return
        // }
        if (openid)
            this.openid = openid;
        if (token)
            this.token = token;
        if (!this.isPreloaded && this.openid && this.token) {
            this.preload(this.openid, this.token).catch((e) => {
                logger_js_1.logger.error('SessionManager', 'MakeStory_LazyPreloadFailed', e);
            });
        }
        this.startSessionFromPrompt(text, 'text', options?.customVoiceUri, options?.type, options?.sharedData);
    }
    getLastPrompt() {
        return wx.getStorageSync('lastPrompt') || null;
    }
    saveLastPrompt(text, source = 'asr') {
        wx.setStorageSync('lastPrompt', text);
        logger_js_1.logger.info('SessionManager', 'SaveLastPrompt', { textLength: text.length, source, storyId: this.currentStoryId });
    }
    onInvalidInput(text) {
        const textLen = text ? text.trim().length : 0;
        const hasActiveSession = !!this.activeSession;
        const status = hasActiveSession ? this.activeSession.getStatus() : 'none';
        const wasPaused = hasActiveSession && status === story_types_js_1.MakeStoryStatus.Paused;
        if (textLen === 0) {
            this.callbacks.onError?.(messages_1.Messages.asr.notClear);
            logger_js_1.logger.warn('SessionManager', 'InvalidInput_Empty', new Error('Empty speech'), {
                textLen,
                hasActiveSession,
                status
            });
        }
        else {
            this.callbacks.onError?.(messages_1.Messages.asr.tooShort);
            logger_js_1.logger.warn('SessionManager', 'InvalidInput_TooShort', new Error('Speech too short'), {
                textLen,
                hasActiveSession,
                status
            });
        }
        if (hasActiveSession) {
            // 录音打断后即使输入无效也不恢复旧播放，避免竞态恢复
            logger_js_1.logger.info('SessionManager', 'InvalidInput_KeepPaused', { status, wasPaused });
        }
    }
    handleAsrError(err) {
        logger_js_1.logger.error('SessionManager', 'ASR error', new Error(err), { hasActiveSession: !!this.activeSession, storyId: this.currentStoryId });
        if (err.includes('auth') || err.includes('deny') || err.includes('fail')) {
            this.asrService.stopRecording();
            this.callbacks.onError?.(messages_1.Messages.recording.authRetry);
        }
        else {
            this.activeSession?.['handleError']?.(err);
            this.callbacks.onError?.(err);
        }
    }
    async playStory(story) {
        if (!story.audioUrls || story.audioUrls.length === 0) {
            return;
        }
        // 先强制停止再销毁旧会话
        try {
            if (this.activeSession) {
                this.activeSession.pause(true); // 强制停止，清空底层音频缓冲
                this.activeSession.destroy();
            }
        }
        catch (e) {
            logger_js_1.logger.error('SessionManager', 'playStory destroy failed', e, { storyId: story.storyId });
        }
        this.activeSession = null; // 立即置空
        logger_js_1.logger.info('SessionManager', 'playStory', { storyId: story.storyId, audioUrlsCount: story.audioUrls.length });
        const selectedRoleId = wx.getStorageSync('selectedRoleId') || voice_role_config_1.DEFAULT_ROLE_ID;
        const voiceConfig = await resolveVoiceConfig(selectedRoleId);
        const config = {
            callbacks: this.callbacks,
            llmConfig: this.llmConfig,
            playbackSpeed: wx.getStorageSync('playbackSpeed') || 1.0,
            openid: this.openid,
            token: this.token,
            voice: voiceConfig.ttsVoiceId,
            customVoiceUri: voiceConfig.customVoiceUri
        };
        this.activeSession = new story_session_1.StorySession(config);
        this.activeSession.playStory(story.audioUrls, story.paragraphs);
    }
    pause() {
        const status = this.getStatus();
        if (status !== story_types_js_1.MakeStoryStatus.Playing) {
            return;
        }
        this.activeSession?.pause();
    }
    resume() {
        const status = this.getStatus();
        if (status !== story_types_js_1.MakeStoryStatus.Paused) {
            return;
        }
        this.activeSession?.resume();
    }
    destroy() {
        if (this.pipelineTracker && !this.activeSession) {
            this.pipelineTracker.onAbandoned('destroyed');
        }
        // 先强制停止再销毁
        if (this.activeSession) {
            this.activeSession.pause(true); // 强制停止，清空底层音频缓冲
            this.activeSession.destroy();
        }
        this.activeSession = null;
        this.pipelineTracker = null;
        this.currentStoryId = null;
        this.asrService.destroy();
    }
    /**
     * 运行时切换角色 (用户从 settings 页面切)
     *
     * 链路:
     *   1. 解析新 roleId 拿 {voice, customVoiceUri, provider}
     *   2. 调 activeSession.player.applyVoiceConfig(voice, customVoiceUri)
     *   3. player 内部: 暂停 + 原子切 provider + 清 i 之后 + 重新派发
     *   4. 写 wx.setStorageSync('selectedRoleId', roleId) 持久化
     *
     * 无 active session 时: 仅写 storage, 静默 return
     */
    async applyVoiceConfig(roleId) {
        try {
            ;
            wx.setStorageSync('selectedRoleId', roleId);
        }
        catch (e) {
            logger_js_1.logger.error('SessionManager', 'applyVoiceConfig setStorage failed', e, { roleId });
        }
        if (!this.activeSession) {
            logger_js_1.logger.info('SessionManager', 'ApplyVoiceConfig_NoActiveSession', { roleId });
            return;
        }
        const voiceConfig = await resolveVoiceConfig(roleId);
        try {
            this.activeSession.applyVoiceConfig(voiceConfig.ttsVoiceId, voiceConfig.customVoiceUri);
            logger_js_1.logger.info('SessionManager', 'ApplyVoiceConfig', { roleId, voice: voiceConfig.ttsVoiceId, customVoiceUri: voiceConfig.customVoiceUri });
        }
        catch (e) {
            logger_js_1.logger.error('SessionManager', 'applyVoiceConfig player failed', e, { roleId });
        }
    }
    /**
     * 解析自定义角色的实际生效 ID
     * 自定义音色不再消耗额度，只查 URI 是否存在
     * 仅对 custom_ 前缀角色调用
     */
    async _resolveCustomVoiceRoleId(selectedRoleId) {
        const voiceUri = await (0, custom_voice_service_1.getVoiceUriByRoleId)(selectedRoleId);
        if (voiceUri) {
            logger_js_1.logger.info('SessionManager', 'CustomVoiceRole_Resolved', { selectedRoleId, voiceUri });
            return selectedRoleId;
        }
        logger_js_1.logger.warn('SessionManager', 'CustomVoiceRoleNotFound_FallbackDefault', { selectedRoleId });
        return voice_role_config_1.DEFAULT_ROLE_ID;
    }
}
exports.StorySessionManager = StorySessionManager;
async function resolveVoiceConfig(roleId) {
    if (roleId.startsWith('custom_')) {
        const uri = await (0, custom_voice_service_1.getVoiceUriByRoleId)(roleId);
        if (uri) {
            logger_js_1.logger.info('SessionManager', 'VoiceConfig_Custom', { roleId, voiceUri: uri });
            return { ttsVoiceId: 'siliconflow-custom', customVoiceUri: uri, provider: 'siliconflow' };
        }
        logger_js_1.logger.warn('SessionManager', 'VoiceConfig_CustomNotFound_Fallback', { roleId });
    }
    const role = (0, voice_role_config_1.getVoiceRoleById)(roleId);
    return {
        ttsVoiceId: role?.voice || voice_role_config_1.DEFAULT_VOICE_ID,
        provider: 'cloud'
    };
}
