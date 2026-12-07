"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StoryGenerator = void 0;
/**
 * StoryGenerator = 封装 LLMStreamService，prompt→段落文本流
 *
 * 职责:
 *   1. 接收 prompt，调用 LLMStreamService 生成故事文本
 *   2. 累积段落，段落到达时触发 onParagraph 回调
 *   3. 生成完成时触发 onComplete 回调，返回完整结果
 *
 * 禁止:
 *   - 不得执行 TTS 合成或音频播放
 *   - 不得管理 ASR 或录音
 *   - 不得管理会话生命周期或 UI 状态
 *
 * 协作方:
 *   - LLMStreamService → 持有，执行流式 LLM 调用
 *   - StorySession → 被它创建和管理
 */
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
const messages_1 = require("../utils/messages");
const llm_stream_js_1 = require("./llm.stream.js");
const cloud_recovery_js_1 = require("../utils/cloud-recovery.js");
class StoryGenerator {
    constructor(callbacks) {
        this.paragraphs = [];
        this.fullText = '';
        this.llmConfig = null;
        this.storyId = '';
        this.callbacks = callbacks || {};
        this.streamService = new llm_stream_js_1.LLMStreamService();
        logger_js_1.logger.debug('StoryGenerator', 'created', {});
    }
    setCallbacks(callbacks) {
        this.callbacks = callbacks;
    }
    setLLMConfig(config) {
        this.llmConfig = config;
    }
    async preloadConfig() {
        if (this.llmConfig)
            return;
        try {
            const config = await this.getLLMConfig();
            if (config)
                this.llmConfig = config;
        }
        catch (e) {
            logger_js_1.logger.warn('StoryGenerator', 'preloadConfig failed', e);
        }
    }
    abort() {
        logger_js_1.logger.debug('StoryGenerator', 'abort', { storyId: this.storyId });
        this.streamService.abort();
    }
    async generate(prompt, storyId) {
        if (storyId)
            this.storyId = storyId;
        logger_js_1.logger.info('StoryGenerator', 'Generate', { storyId: this.storyId, promptLength: prompt.length, hasLLmConfig: !!this.llmConfig });
        const openid = wx.getStorageSync('openid') || '';
        const token = state_js_1.state.authToken || '';
        if (!openid || !token) {
            logger_js_1.logger.warn('StoryGenerator', 'Generate_MissingAuth', new Error('no openid or token'), { storyId: this.storyId, hasOpenid: !!openid, hasToken: !!token });
            this.callbacks.onError?.(messages_1.Messages.system.loginFirst);
            return;
        }
        const llmConfig = await this.getLLMConfig();
        if (!llmConfig) {
            logger_js_1.logger.warn('StoryGenerator', 'Generate_NoLLMConfig', new Error('llmConfig is null'), { storyId: this.storyId });
            this.callbacks.onError?.(messages_1.Messages.system.llmConfigFailed);
            return;
        }
        this.paragraphs = [];
        this.fullText = '';
        this.streamService.setCallbacks({
            onToken: (token) => { },
            onParagraph: (para, index) => {
                logger_js_1.logger.info('StoryGenerator', 'OnParagraph', { storyId: this.storyId, index, paraLength: para.length, paraPreview: para.substring(0, 20) });
                this.paragraphs[index] = para;
                this.fullText += para;
                this.callbacks.onParagraph?.(para, index);
            },
            onComplete: (fullText) => {
                logger_js_1.logger.info('StoryGenerator', 'OnComplete', { storyId: this.storyId, paragraphCount: this.paragraphs.length, fullTextLength: fullText.length });
                this.fullText = fullText;
                const storyId = 'story_' + Date.now();
                this.callbacks.onComplete?.({
                    storyId,
                    title: this.extractTitle(fullText),
                    text: fullText,
                    paragraphs: [...this.paragraphs],
                    audioUrls: [],
                    paragraphCount: this.paragraphs.length,
                    status: 'completed'
                });
            },
            onError: (err) => {
                logger_js_1.logger.error('StoryGenerator', 'GenerateError', new Error(err), { storyId: this.storyId, openid: !!openid });
                this.callbacks.onError?.(err);
            }
        });
        await this.streamService.generate(prompt, llmConfig, this.storyId);
    }
    async getLLMConfig() {
        if (this.llmConfig) {
            return this.llmConfig;
        }
        try {
            const res = await (0, cloud_recovery_js_1.callWithRecovery)('getConfig', {
                keys: ['llm_base_url', 'llm_model', 'llm_provider', 'system_prompt', 'max_story_length', 'paragraph_length']
            });
            const result = res.result || {};
            if (result.code === 0 && result.config) {
                const cfg = result.config;
                const config = {
                    baseUrl: cfg.llm_base_url,
                    model: cfg.llm_model,
                    provider: cfg.llm_provider,
                    maxTokens: cfg.max_story_length,
                    systemPrompt: (cfg.system_prompt || ''),
                    paragraphLength: cfg.paragraph_length
                };
                return config;
            }
        }
        catch (e) {
            logger_js_1.logger.error('StoryGenerator', 'get config failed', e, { storyId: this.storyId });
        }
        this.callbacks.onError?.(messages_1.Messages.system.llmConfigRetry);
        return null;
    }
    extractTitle(script) {
        const firstSentence = script.split(/[.!?]/)[0];
        if (firstSentence && firstSentence.length > 2) {
            return firstSentence.substring(0, 15) + '...';
        }
        return '精彩故事';
    }
}
exports.StoryGenerator = StoryGenerator;
