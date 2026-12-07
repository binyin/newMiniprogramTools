"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TtsService = void 0;
/**
 * TtsService = 遗留独立 TTS（主管线已用 tts/ 子目录替代）
 *
 * 职责:
 *   1. 任务队列+并发控制，将段落文本转为音频文件
 *   2. 管理 TTS provider 创建和 token 刷新
 *   3. 音频文件保存到文件系统
 *
 * 禁止:
 *   - 不得管理音频播放（仅产出音频文件）
 *   - 不得管理 ASR、LLM 或会话生命周期
 *
 * 协作方:
 *   - tts/factory.ts → 调用 createTTSProvider 创建 provider
 *   - StorySession → 被它调用（旧路径）
 *
 * 备注: 主管线已使用 tts/ 子目录的 TtsSynthesizer+TtsQueue 替代本服务
 */
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
const api_key_1 = require("./api-key");
const factory_1 = require("./tts/factory");
const types_1 = require("./tts/types");
const TTS_BASE = 'https://api.siliconflow.cn';
const DEFAULT_CONFIG = {
    provider: 'cloud',
    cloudFunction: 'edge-tts-proxy',
    model: 'FunAudioLLM/CosyVoice2-0.5B',
    voice: 'zh-CN-XiaoxiaoNeural',
    speed: 1.0,
    responseFormat: 'mp3'
};
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
class TtsService {
    constructor(callbacks, config) {
        this.storyId = '';
        this.taskQueue = [];
        this.runningCount = 0;
        this.maxConcurrent = 3;
        this.isProcessing = false;
        this.pendingIndices = new Set();
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.callbacks = callbacks || {};
    }
    setConfig(config) {
        this.config = { ...this.config, ...config };
    }
    getConfig() {
        return { ...this.config };
    }
    getCloudFunctionName() {
        return this.config.cloudFunction || '';
    }
    setCallbacks(callbacks) {
        this.callbacks = callbacks;
    }
    setStoryId(id) {
        this.storyId = id;
    }
    async preloadOne(text, index, storyId) {
        if (this.pendingIndices.has(index)) {
            logger_js_1.logger.info('TTS', 'PreloadOne_SkippedDuplicate', { index, storyId });
            return Promise.reject(new Error('skipped_duplicate'));
        }
        this.pendingIndices.add(index);
        this.storyId = storyId;
        logger_js_1.logger.info('TTS', 'PreloadOne_Queued', { index, storyId, textLength: text.length, queueSize: this.taskQueue.length });
        return new Promise((resolve, reject) => {
            this.taskQueue.push({ index, text, storyId, resolve, reject });
            this.processQueue();
        });
    }
    clearPending() {
        const taskCount = this.taskQueue.length;
        logger_js_1.logger.info('TTS', 'ClearPending', { taskCount, storyId: this.storyId });
        this.pendingIndices.clear();
        while (this.taskQueue.length > 0) {
            const task = this.taskQueue.shift();
            if (task)
                task.reject(new Error('cancelled'));
        }
    }
    async processQueue() {
        if (this.isProcessing)
            return;
        this.isProcessing = true;
        while (this.taskQueue.length > 0 && this.runningCount < this.maxConcurrent) {
            const task = this.taskQueue.shift();
            if (!task)
                break;
            this.runningCount++;
            const { index, text, storyId, resolve, reject } = task;
            logger_js_1.logger.info('TTS', 'ProcessQueue_Start', { index, storyId, textLength: text.length, runningCount: this.runningCount, queueRemaining: this.taskQueue.length });
            this.executeConvert(text, index, storyId)
                .then((url) => {
                logger_js_1.logger.info('TTS', 'ProcessQueue_Success', { index, storyId, url });
                resolve(url);
                this.callbacks.onAudioReady?.(url, index);
            })
                .catch((e) => {
                logger_js_1.logger.error('TTS', 'ProcessQueue_Failed', new Error(e.message), { index, storyId });
                reject(e);
            })
                .finally(() => {
                this.runningCount--;
                this.pendingIndices.delete(task.index);
                this.processQueue();
            });
        }
        this.isProcessing = false;
    }
    async executeConvert(text, index, storyId) {
        logger_js_1.logger.info('TTS', 'ExecuteConvert', {
            index, storyId, provider: this.config.provider,
            voice: this.config.voice, speed: this.config.speed,
            customVoiceUri: this.config.customVoiceUri
        });
        try {
            return await this.executeConvertCore(text, index, storyId);
        }
        catch (e) {
            if (this.shouldFallbackCustomVoice(e)) {
                return this.fallbackToDefaultVoice(text, index, storyId, e);
            }
            if (this.config.provider === 'cloud' && this.isTokenExpired(e)) {
                return this.refreshTokenAndRetry(text, index, storyId);
            }
            throw e;
        }
    }
    shouldFallbackCustomVoice(e) {
        if (!this.config.customVoiceUri)
            return false;
        if (!(e instanceof types_1.TTSError))
            return false;
        if (e.provider !== 'siliconflow')
            return false;
        const status = e.httpStatus;
        return status === 400 || status === 403 || status === 404;
    }
    async fallbackToDefaultVoice(text, index, storyId, lastErr) {
        logger_js_1.logger.warn('TTS', 'CustomVoice_FallbackToDefault', {
            index, storyId,
            failedVoiceUri: this.config.customVoiceUri,
            httpStatus: lastErr.httpStatus,
            reason: 'inaccessible custom voice (likely private to original owner)'
        });
        const saved = this.config.customVoiceUri;
        this.config.customVoiceUri = undefined;
        try {
            return await this.executeConvertCore(text, index, storyId);
        }
        finally {
            this.config.customVoiceUri = saved;
        }
    }
    async executeConvertCore(text, index, storyId) {
        const provider = (0, factory_1.createTTSProvider)(this.config, {
            getApiKey: async (p) => {
                if (p === 'siliconflow') {
                    let key = (0, api_key_1.getCachedApiKey)('siliconflow');
                    if (!key)
                        key = await (0, api_key_1.preloadApiKey)('siliconflow');
                    return key;
                }
                return null;
            }
        });
        const voice = this.config.customVoiceUri || this.config.voice;
        const result = await provider.synthesize({ text, voice, speed: this.config.speed });
        logger_js_1.logger.info('TTS', 'ExecuteConvert_ProviderDone', {
            index, storyId, provider: result.provider, voiceKind: result.voiceKind,
            voiceUsed: result.voiceUsed, bytes: result.bytes, durationMs: result.durationMs, attempt: result.attempt
        });
        return this.saveAudioBuffer(result.audio, storyId, index);
    }
    isTokenExpired(e) {
        const msg = e?.message || String(e);
        return msg.includes('token 无效') || msg.includes('token已过期') || msg.includes('UNAUTHORIZED');
    }
    async refreshTokenAndRetry(text, index, storyId) {
        try {
            logger_js_1.logger.info('TTS', 'refreshing auth token for retry', { index, storyId });
            await sleep(400);
            const authResult = await wx.cloud.callFunction({ name: 'getAuth', data: {} });
            const authData = authResult.result || {};
            if (authData.code === 0) {
                (0, state_js_1.setAuthToken)(authData.token);
                logger_js_1.logger.info('TTS', 'token refreshed, retrying', { index, storyId });
                return await this.executeConvertCore(text, index, storyId);
            }
            throw new Error(`getAuth failed: code=${authData.code}`);
        }
        catch (refreshErr) {
            logger_js_1.logger.error('TTS', 'token refresh failed', refreshErr, { index, storyId });
            throw refreshErr;
        }
    }
    async saveAudioBuffer(arrayBuf, storyId, index) {
        const storyDir = `${wx.env.USER_DATA_PATH}/audio_stories/${storyId}`;
        const localPath = `${storyDir}/${index}.mp3`;
        const fs = wx.getFileSystemManager();
        logger_js_1.logger.info('TTS', 'SaveAudioBuffer', { storyId, index, byteLength: arrayBuf.byteLength, localPath });
        try {
            fs.mkdirSync(storyDir, true);
        }
        catch (e) {
            const errMsg = (e && (e.errMsg || e.message)) || '';
            if (typeof errMsg === 'string' && errMsg.includes('already exists')) {
                logger_js_1.logger.debug('TTS', 'directory already exists, continue', { storyDir });
            }
            else {
                logger_js_1.logger.error('TTS', 'failed to create directory', e, { storyDir });
                throw e;
            }
        }
        await new Promise((resolve, reject) => {
            fs.writeFile({
                filePath: localPath,
                data: arrayBuf,
                success: () => resolve(),
                fail: reject
            });
        });
        return localPath;
    }
    async convertBatch(paragraphs, storyId) {
        const results = [];
        for (let i = 0; i < paragraphs.length; i++) {
            try {
                const audioUrl = await this.preloadOne(paragraphs[i], i, storyId);
                results[i] = audioUrl;
            }
            catch (e) {
                // 失败由调用方处理
            }
        }
        return results;
    }
}
exports.TtsService = TtsService;
