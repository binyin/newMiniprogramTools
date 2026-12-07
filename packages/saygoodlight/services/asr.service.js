"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AsrService = void 0;
/**
 * AsrService = 录音+VAD+百度ASR，语音→文字
 *
 * 职责:
 *   1. 管理 wx.getRecorderManager() 录音生命周期
 *   2. 客户端 VAD (语音活动检测)，基于帧能量计算
 *   3. 发送音频分片到百度 ASR API 进行语音识别
 *   4. 累积识别文本，触发分片完成/文本更新回调
 *   5. 超时自动停止录音
 *
 * 禁止:
 *   - 不得执行 LLM 生成或 TTS 合成
 *   - 不得管理故事会话生命周期
 *   - 不得管理音频播放
 *   - 不得解析音色配置
 *
 * 协作方:
 *   - StorySessionManager → 被它创建和管理
 *   - 百度 ASR API → 网络调用目标
 *   - wx.getRecorderManager → 底层录音引擎
 */
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
const story_status_js_1 = require("./story.status.js");
const crypto_js_1 = require("../utils/crypto.js");
const cloud_recovery_js_1 = require("../utils/cloud-recovery.js");
const DEFAULT_CONFIG = {
    maxDuration: 15000,
    sampleRate: 16000,
    format: 'pcm',
    vadThreshold: 40,
    vadSilenceMs: 800
};
const BAIDU_OAUTH_URL = 'https://aip.baidubce.com/oauth/2.0/token';
// 上线发布，使用极速版
//const BAIDU_ASR_URL = 'https://vop.baidu.com/server_api'
const BAIDU_ASR_URL = 'https://vop.baidu.com/pro_api';
const TOKEN_KEY = 'baidu_asr_token';
const TOKEN_EXPIRES_KEY = 'baidu_asr_token_expires';
class AsrService {
    constructor(callbacks, config) {
        this.recorderManager = null;
        this.isRecording = false;
        this.accumulatedText = '';
        this.frameBuffers = [];
        this.silenceStartTime = 0;
        this.maxDurationTimer = null;
        this.lastState = 'init';
        this.hasValidSpeech = false;
        this.creds = null;
        this.sessionStartTime = 0;
        this.cancelMode = false;
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.callbacks = callbacks || {};
    }
    async preload(openid, token) {
        if (this.creds)
            return;
        try {
            const cloudFnResult = await (0, cloud_recovery_js_1.callWithRecovery)('baidu-asr-key', { openid, token });
            const result = cloudFnResult.result || cloudFnResult;
            if (result?.code === 0) {
                this.creds = this.decryptCreds(result.encrypted, result.iv);
                this.creds.appid = result.appid;
                const oauthToken = await this.ensureAccessToken();
            }
            else {
                logger_js_1.logger.error('ASR', 'PreloadFailed', new Error(result?.msg || 'preload failed'), { code: result?.code });
            }
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'PreloadError', e, { openid: !!openid });
        }
    }
    hasCredentials() {
        return this.creds !== null;
    }
    async initCredentials() {
        if (this.creds) {
            return;
        }
        const openid = wx.getStorageSync('openid') || '';
        const token = state_js_1.state.authToken || '';
        try {
            const cloudFnResult = await (0, cloud_recovery_js_1.callWithRecovery)('baidu-asr-key', { openid, token });
            const result = cloudFnResult.result || cloudFnResult;
            if (result?.code === 0) {
                this.creds = this.decryptCreds(result.encrypted, result.iv);
                this.creds.appid = result.appid;
            }
            else {
                logger_js_1.logger.error('ASR', 'LoadCredsFailed', new Error(result?.msg || 'load failed'), { code: result?.code, msg: result?.msg });
            }
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'InitCredentials', e, { openid: !!openid, error: e.message });
        }
    }
    decryptCreds(encrypted, ivHex) {
        try {
            const jsonStr = (0, crypto_js_1.aes256CbcDecrypt)(encrypted, undefined, ivHex);
            return JSON.parse(jsonStr);
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'decryptCreds failed', e, { error: e.message });
            throw e;
        }
    }
    startRecording() {
        if (this.isRecording)
            return;
        this.initRecorder();
        this.resetInternalState();
        this.isRecording = true;
        this.sessionStartTime = Date.now();
        logger_js_1.logger.info('ASR', 'StartRecording', { hasCreds: !!this.creds, maxDuration: this.config.maxDuration, sampleRate: this.config.sampleRate });
        story_status_js_1.StatusLogger.asr(this.lastState, story_status_js_1.AsrStatus.Start, 'User press button');
        this.lastState = story_status_js_1.AsrStatus.Start;
        this.recorderManager.start({
            duration: this.config.maxDuration,
            sampleRate: this.config.sampleRate,
            numberOfChannels: 1,
            encodeBitRate: 32000,
            format: this.config.format,
            frameSize: 100
        });
        this.maxDurationTimer = setTimeout(() => {
            if (this.isRecording) {
                logger_js_1.logger.info('ASR', 'MaxDurationTimeout', { maxDuration: this.config.maxDuration, sessionDuration: Date.now() - this.sessionStartTime });
                this.callbacks.onTimeout?.();
                this.stopRecording('TIMEOUT');
            }
        }, this.config.maxDuration);
    }
    stopRecording(reason = 'MANUAL') {
        if (!this.isRecording)
            return;
        this.isRecording = false;
        this.clearTimers();
        logger_js_1.logger.info('ASR', 'StopRecording', { reason, hasValidSpeech: this.hasValidSpeech, frameBufferCount: this.frameBuffers.length, accumulatedTextLength: this.accumulatedText.length, duration: Date.now() - this.sessionStartTime });
        if (this.recorderManager) {
            this.recorderManager.stop();
        }
        const prev = this.lastState;
        this.lastState = story_status_js_1.AsrStatus.Complete;
        story_status_js_1.StatusLogger.asr(prev, story_status_js_1.AsrStatus.Complete, `Reason:${reason}`);
    }
    cancelRecording() {
        if (!this.isRecording)
            return;
        logger_js_1.logger.info('ASR', 'CancelRecording', { hasAccumulatedText: !!this.accumulatedText, frameBufferCount: this.frameBuffers.length });
        this.cancelMode = true;
        this.stopRecording('CANCEL');
    }
    initRecorder() {
        if (this.recorderManager)
            return;
        this.recorderManager = wx.getRecorderManager();
        this.recorderManager.onFrameRecorded((res) => {
            this.handleAudioFrame(res.frameBuffer);
        });
        this.recorderManager.onStop((res) => {
            const tempFilePath = res?.tempFilePath;
            if (this.cancelMode) {
                this.cancelMode = false;
                logger_js_1.logger.info('ASR', 'OnStop_Cancelled_Discard', { hasTempFilePath: !!tempFilePath });
                if (tempFilePath) {
                    try {
                        wx.getFileSystemManager().unlink({ filePath: tempFilePath });
                    }
                    catch (e) { /* 用户取消时清理临时文件，失败忽略 */ }
                }
                this.resetInternalState();
                return;
            }
            logger_js_1.logger.info('ASR', 'OnStopCallback', { hasRes: !!res, hasTempFilePath: !!tempFilePath });
            if (!tempFilePath) {
                logger_js_1.logger.error('ASR', 'OnStop_NoTempFile', new Error('onStop回调缺少tempFilePath'), { res });
                return;
            }
            this.processFinalRest(tempFilePath);
        });
        this.recorderManager.onError((res) => {
            logger_js_1.logger.error('ASR', 'Recorder Error', new Error(res.errMsg));
            this.stopRecording('ERROR');
            this.callbacks.onError?.(res.errMsg);
        });
    }
    handleAudioFrame(buffer) {
        if (!this.isRecording)
            return;
        this.frameBuffers.push(buffer);
        const energy = this.calculateEnergy(buffer);
        const now = Date.now();
        if (!this.hasValidSpeech && energy < this.config.vadThreshold)
            return;
        if (!this.hasValidSpeech && energy >= this.config.vadThreshold) {
            logger_js_1.logger.info('ASR', 'AudioFrame_SpeechDetected', { energy, threshold: this.config.vadThreshold, frameIndex: this.frameBuffers.length });
            this.hasValidSpeech = true;
        }
        if (this.hasValidSpeech) {
            if (energy < this.config.vadThreshold) {
                if (this.silenceStartTime === 0) {
                    logger_js_1.logger.info('ASR', 'AudioFrame_SilenceStart', { energy, silenceStartTime: now, frameIndex: this.frameBuffers.length });
                    this.silenceStartTime = now;
                }
                else if (now - this.silenceStartTime > this.config.vadSilenceMs) {
                    logger_js_1.logger.info('ASR', 'AudioFrame_VadTrigger', { silenceDurationMs: now - this.silenceStartTime, vadSilenceMs: this.config.vadSilenceMs, frameIndex: this.frameBuffers.length });
                    this.silenceStartTime = 0;
                    this.triggerPartialRecognition();
                }
            }
            else {
                this.silenceStartTime = 0;
            }
        }
    }
    async triggerPartialRecognition() {
        if (this.frameBuffers.length === 0)
            return;
        const chunksToProcess = [...this.frameBuffers];
        this.frameBuffers = [];
        const combinedBuffer = this.concatenateBuffers(chunksToProcess);
        logger_js_1.logger.info('ASR', 'PartialRecognition_Start', { chunkCount: chunksToProcess.length, bufferSize: combinedBuffer.byteLength, accumulatedTextLength: this.accumulatedText.length });
        const res = await this.callBaiduAsr(combinedBuffer);
        logger_js_1.logger.info('ASR', 'PartialRecognition_Result', { hasText: !!res.text, textPreview: res.text?.substring(0, 20), newAccumulatedLength: this.accumulatedText.length + (res.text?.length || 0) });
        if (res.text) {
            this.accumulatedText += res.text;
            this.callbacks.onTextUpdate?.(this.accumulatedText);
            this.callbacks.onChunkComplete?.(this.accumulatedText, false);
        }
    }
    async processFinalRest(tempFilePath) {
        const fs = wx.getFileSystemManager();
        logger_js_1.logger.info('ASR', 'ProcessFinalRest_Start', { tempFilePath, frameBuffersCount: this.frameBuffers.length, accumulatedTextLength: this.accumulatedText.length, hasValidSpeech: this.hasValidSpeech });
        try {
            const buffer = fs.readFileSync(tempFilePath);
            logger_js_1.logger.info('ASR', 'ProcessFinalRest_Buffer', { byteLength: buffer?.byteLength });
            if (buffer?.byteLength > 0) {
                const audioBuffer = buffer.buffer || buffer;
                const res = await this.callBaiduAsr(audioBuffer);
                logger_js_1.logger.info('ASR', 'ProcessFinalRest_AsrDone', { hasText: !!res.text, textPreview: res.text?.substring(0, 20), accumulatedTextLength: this.accumulatedText.length });
                if (res.text)
                    this.accumulatedText += res.text;
            }
            else if (this.frameBuffers.length > 0) {
                logger_js_1.logger.info('ASR', 'ProcessFinalRest_UseFrameBuffers', { frameBuffersCount: this.frameBuffers.length });
                const res = await this.callBaiduAsr(this.concatenateBuffers(this.frameBuffers));
                logger_js_1.logger.info('ASR', 'ProcessFinalRest_FrameAsrDone', { hasText: !!res.text, textPreview: res.text?.substring(0, 20) });
                if (res.text)
                    this.accumulatedText += res.text;
            }
            else {
                logger_js_1.logger.info('ASR', 'ProcessFinalRest_Empty', { tempFilePath });
                this.callbacks.onTextUpdate?.('');
                this.callbacks.onChunkComplete?.('', true);
                try {
                    fs.unlink({ filePath: tempFilePath });
                }
                catch (e) {
                    logger_js_1.logger.warn('ASR', 'empty buffer cleanup failed', e);
                }
                return;
            }
            logger_js_1.logger.info('ASR', 'ProcessFinalRest_OnChunkComplete', { accumulatedTextLength: this.accumulatedText.length, textPreview: this.accumulatedText.substring(0, 20) });
            this.callbacks.onTextUpdate?.(this.accumulatedText);
            this.callbacks.onChunkComplete?.(this.accumulatedText, true);
            fs.unlink({ filePath: tempFilePath });
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'ProcessFinalRest', e, { tempFilePath, frameBuffersCount: this.frameBuffers.length });
            try {
                fs.unlink({ filePath: tempFilePath });
            }
            catch (e2) {
                logger_js_1.logger.warn('ASR', 'ProcessFinalRest cleanup failed', e2);
            }
        }
    }
    async callBaiduAsr(buffer, retryCount = 0) {
        logger_js_1.logger.info('ASR', 'CallBaiduAsr', { bufferSize: buffer?.byteLength, retryCount, hasCreds: !!this.creds });
        if (!this.creds) {
            await this.initCredentials();
            if (!this.creds) {
                logger_js_1.logger.error('ASR', 'NoCredentials', new Error('凭证获取失败'), { hasCreds: false });
                return { text: '' };
            }
        }
        const token = await this.ensureAccessToken();
        if (!token) {
            logger_js_1.logger.error('ASR', 'NoAccessToken', new Error('access_token获取失败'), { apiKeyPrefix: this.creds?.apiKey?.substring(0, 6) });
            return { text: '' };
        }
        try {
            const cuid = 'saygoodlight_' + (wx.getStorageSync('openid') || Date.now());
            const devPid = 80001;
            const requestUrl = `${BAIDU_ASR_URL}?cuid=${cuid}&token=${token}&dev_pid=${devPid}`;
            const response = await new Promise((resolve, reject) => {
                wx.request({
                    url: requestUrl,
                    method: 'POST',
                    data: buffer,
                    header: {
                        'Content-Type': 'audio/pcm;rate=16000'
                    },
                    success: resolve,
                    fail: reject
                });
            });
            const data = response.data;
            if (data?.err_no === 0) {
                const confidence = data.confidence ?? 1.0;
                const text = (data.result || []).join('');
                if (confidence < 0.6) {
                    logger_js_1.logger.warn('ASR', 'LowConfidence', new Error(`confidence=${confidence}`), { bufferSize: buffer?.byteLength, text });
                    return { text: '' };
                }
                return { text };
            }
            logger_js_1.logger.warn('ASR', 'BaiduApiError', new Error(`err_no=${data?.err_no}`), {
                err_no: data?.err_no,
                err_msg: data?.err_msg,
                bufferSize: buffer?.byteLength,
                retryCount
            });
            if ((data?.err_no === 111 || data?.err_no === 110) && retryCount < 1) {
                this.clearTokenCache();
                return this.callBaiduAsr(buffer, retryCount + 1);
            }
            return { text: '' };
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'CallBaiduAsr', e, { bufferSize: buffer?.byteLength, retryCount });
            return { text: '' };
        }
    }
    async ensureAccessToken() {
        const cached = this.loadTokenFromStorage();
        if (cached && cached.expiresAt > Date.now()) {
            return cached.token;
        }
        if (!this.creds) {
            logger_js_1.logger.error('ASR', 'creds is null');
            return null;
        }
        logger_js_1.logger.warn('ASR', 'GetToken failed from catch. get again.');
        try {
            const oauthUrl = `${BAIDU_OAUTH_URL}?grant_type=client_credentials&client_id=${this.creds.apiKey}&client_secret=${this.creds.secretKey}`;
            const response = await new Promise((resolve, reject) => {
                wx.request({
                    url: oauthUrl,
                    method: 'POST',
                    success: resolve,
                    fail: reject
                });
            });
            if (response.data?.access_token) {
                const expiresAt = Date.now() + (response.data.expires_in - 300) * 1000;
                this.saveTokenToStorage({ token: response.data.access_token, expiresAt });
                return response.data.access_token;
            }
        }
        catch (e) {
            logger_js_1.logger.error('ASR', 'GetToken', e, { apiKeyPrefix: this.creds?.apiKey?.substring(0, 6) });
        }
        return null;
    }
    loadTokenFromStorage() {
        try {
            const token = wx.getStorageSync(TOKEN_KEY);
            const expiresAt = wx.getStorageSync(TOKEN_EXPIRES_KEY);
            if (token && expiresAt) {
                return { token, expiresAt };
            }
        }
        catch (e) {
            logger_js_1.logger.warn('ASR', 'loadTokenFromStorage failed', e);
        }
        return null;
    }
    saveTokenToStorage(cache) {
        wx.setStorageSync(TOKEN_KEY, cache.token);
        wx.setStorageSync(TOKEN_EXPIRES_KEY, cache.expiresAt);
    }
    clearTokenCache() {
        wx.removeStorageSync(TOKEN_KEY);
        wx.removeStorageSync(TOKEN_EXPIRES_KEY);
    }
    calculateEnergy(buffer) {
        const view = new Uint8Array(buffer);
        let sum = 0;
        for (let i = 0; i < view.length; i++) {
            const sample = view[i] - 128;
            sum += sample * sample;
        }
        return Math.sqrt(sum / view.length);
    }
    concatenateBuffers(buffers) {
        const totalLen = buffers.reduce((acc, b) => acc + b.byteLength, 0);
        const combined = new Uint8Array(totalLen);
        let offset = 0;
        for (const b of buffers) {
            combined.set(new Uint8Array(b), offset);
            offset += b.byteLength;
        }
        return combined.buffer;
    }
    resetInternalState() {
        this.accumulatedText = '';
        this.frameBuffers = [];
        this.silenceStartTime = 0;
        this.hasValidSpeech = false;
    }
    clearTimers() {
        if (this.maxDurationTimer) {
            clearTimeout(this.maxDurationTimer);
            this.maxDurationTimer = null;
        }
    }
    destroy() {
        this.stopRecording('DESTROY');
        this.clearTimers();
    }
}
exports.AsrService = AsrService;
