"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AudioQueueManager = void 0;
const story_status_js_1 = require("./story.status.js");
const messages_js_1 = require("../utils/messages.js");
const logger_js_1 = require("../utils/logger.js");
class AudioQueueManager {
    constructor(callbacks) {
        this.queue = [];
        this.currentIndex = 0;
        this.bgAudioManager = null;
        this.preloadedContext = null;
        this.callbacks = null;
        this.isPlaying = false;
        this.enabled = true;
        this.lastState = 'init';
        this.storyTitle = messages_js_1.Messages.share.title;
        this.generationComplete = false;
        this.pausedWhilePlaying = false;
        this.pauseTime = null;
        this.boundOnEnded = null;
        this.boundOnPlay = null;
        this.firstAudioPlayedTime = 0;
        this.boundOnPause = null;
        this.boundOnStop = null;
        this.boundOnTimeUpdate = null;
        this.stoppedByUser = false;
        this.destroyed = false;
        this.storyId = '';
        this.callbacks = callbacks || null;
        this.initAudioContexts();
    }
    initAudioContexts() {
        this.bgAudioManager = wx.getBackgroundAudioManager();
        this.boundOnEnded = () => {
            if (this.destroyed)
                return;
            this.onAudioEnded();
        };
        this.boundOnPlay = () => {
            if (this.destroyed)
                return;
            this.isPlaying = true;
            if (this.currentIndex === 0 && this.firstAudioPlayedTime === 0) {
                this.firstAudioPlayedTime = Date.now();
                this.callbacks?.onFirstAudioPlayed?.(this.firstAudioPlayedTime);
            }
        };
        this.boundOnPause = () => {
            if (this.destroyed)
                return;
            this.isPlaying = false;
        };
        this.boundOnStop = () => {
            if (this.destroyed)
                return;
            this.isPlaying = false;
            this.stoppedByUser = true;
            logger_js_1.logger.warn('AudioQueueManager', 'BgAudio_Stopped', {
                index: this.currentIndex,
                queueLength: this.queue.length,
                pausedWhilePlaying: this.pausedWhilePlaying
            });
        };
        this.boundOnTimeUpdate = () => {
            if (this.destroyed)
                return;
            if (!this.bgAudioManager)
                return;
            if (this.callbacks?.onTimeUpdate) {
                this.callbacks.onTimeUpdate(this.bgAudioManager.currentTime || 0, this.bgAudioManager.duration || 0);
            }
        };
        this.bgAudioManager.onEnded(this.boundOnEnded);
        this.bgAudioManager.onPlay(this.boundOnPlay);
        this.bgAudioManager.onPause(this.boundOnPause);
        this.bgAudioManager.onStop(this.boundOnStop);
        this.bgAudioManager.onTimeUpdate(this.boundOnTimeUpdate);
        if (this.bgAudioManager.onError) {
            this.bgAudioManager.onError((err) => {
                logger_js_1.logger.warn('AudioQueueManager', 'BgAudio_Error', {
                    error: err?.errMsg || err?.message || 'Unknown',
                    index: this.currentIndex,
                    queueLength: this.queue.length,
                    isPlaying: this.isPlaying
                });
                this.callbacks?.onError?.(err, this.currentIndex);
            });
        }
        this.preloadedContext = wx.createInnerAudioContext();
    }
    addItem(index, text) {
        this.queue.push({
            index,
            text,
            audioUrl: '',
            status: 'pending'
        });
        // 如果加入的正好是当前需要的，且当前没有在播放，尝试启动播放
        if (index === this.currentIndex && !this.isPlaying && this.enabled) {
            this.playCurrent();
        }
    }
    loadStory(audioUrls, texts) {
        this.queue = [];
        this.currentIndex = 0;
        this.generationComplete = true;
        for (let i = 0; i < audioUrls.length; i++) {
            this.queue.push({
                index: i,
                text: texts?.[i] || '',
                audioUrl: audioUrls[i],
                status: 'ready'
            });
        }
    }
    setAudioReady(index, audioUrl) {
        const item = this.queue.find(q => q.index === index);
        if (item) {
            item.audioUrl = audioUrl;
            item.status = 'ready';
            // 1. 首段就绪回调通知
            if (index === 0 && !this.isPlaying) {
                const prev = this.lastState;
                this.lastState = story_status_js_1.PlayStatus.WaitingTts;
                story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.WaitingTts, 'setAudioReady()');
                this.callbacks?.onFirstAudioReady?.();
            }
            // 2. 解耦条件：如果是当前需要播放的，立刻执行播放控制（修复原else if被跳过的Bug）
            if (index === this.currentIndex && !this.isPlaying && this.enabled) {
                this.playCurrent();
            }
            this.callbacks?.onAudioReady?.(index);
        }
    }
    playCurrent() {
        // 队列全部消费完毕的情况
        if (this.currentIndex >= this.queue.length) {
            if (this.generationComplete) {
                this.callbacks?.onAllComplete?.();
                const prev = this.lastState;
                this.lastState = story_status_js_1.PlayStatus.Complete;
                story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.Complete, 'playCurrent(complete)', this.queue.length, this.queue.length);
            }
            else {
                // AI 还在拼命吐字，音频还没跟上
                const prev = this.lastState;
                this.lastState = story_status_js_1.PlayStatus.WaitingData;
                story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.WaitingData, 'playCurrent(waiting)', this.currentIndex, this.queue.length);
                this.callbacks?.onPlayWaiting?.(this.currentIndex, this.queue.length);
                logger_js_1.logger.warn('AudioQueueManager', 'PlayCurrent_WaitingGeneration', {
                    currentIndex: this.currentIndex,
                    queueLength: this.queue.length,
                    generationComplete: this.generationComplete
                });
            }
            return;
        }
        const item = this.queue[this.currentIndex];
        // 核心修复：中途某段落的 TTS 还没转换完成，通知 UI 层进入等待状态
        if (!item || !item.audioUrl) {
            const prev = this.lastState;
            this.lastState = story_status_js_1.PlayStatus.WaitingData;
            story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.WaitingData, 'playCurrent(missing_url)', this.currentIndex, this.queue.length);
            logger_js_1.logger.warn('AudioQueueManager', 'PlayCurrent_MissingAudioUrl', { index: this.currentIndex, hasItem: !!item, hasAudioUrl: item?.audioUrl, queueLength: this.queue.length, generationComplete: this.generationComplete });
            this.callbacks?.onPlayWaiting?.(this.currentIndex, this.queue.length);
            return;
        }
        item.status = 'playing';
        const audioSrc = item.audioUrl.includes('://') ? item.audioUrl : `${wx.env.USER_DATA_PATH}/${item.audioUrl}`;
        // 仅首段设置 title/cover，避免每段重设触发 iOS 媒体元数据播报
        if (this.currentIndex === 0) {
            this.bgAudioManager.title = this.storyTitle;
            this.bgAudioManager.coverImgUrl = AudioQueueManager.COVER_URL;
        }
        this.bgAudioManager.src = audioSrc;
        this.isPlaying = true;
        logger_js_1.logger.info('AudioQueueManager', 'playCurrent', { storyId: this.storyId, index: this.currentIndex, total: this.queue.length, coverImgUrl: AudioQueueManager.COVER_URL });
        this.callbacks?.onPlayStart?.(this.currentIndex, item.text);
        const prev = this.lastState;
        this.lastState = story_status_js_1.PlayStatus.Paragraph;
        story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.Paragraph, 'playCurrent()', this.currentIndex, this.queue.length);
        // 智能预加载下一段音频到缓存
        this.preloadNext();
    }
    preloadNext() {
        const nextIndex = this.currentIndex + 1;
        if (nextIndex < this.queue.length) {
            const nextItem = this.queue[nextIndex];
            if (nextItem && nextItem.audioUrl && this.preloadedContext) {
                const audioSrc = nextItem.audioUrl.includes('://') ? nextItem.audioUrl : `${wx.env.USER_DATA_PATH}/${nextItem.audioUrl}`;
                // 利用 InnerAudioContext 静默设置 src 触发微信底层网络缓存
                this.preloadedContext.src = audioSrc;
            }
        }
    }
    onAudioEnded() {
        const item = this.queue[this.currentIndex];
        if (item) {
            item.status = 'played';
        }
        const completedIndex = this.currentIndex;
        logger_js_1.logger.info('AudioQueueManager', 'AudioEnded', { completedIndex, nextIndex: this.currentIndex + 1, queueLength: this.queue.length });
        this.callbacks?.onPlayComplete?.(completedIndex);
        this.currentIndex++;
        this.isPlaying = false;
        const prev = this.lastState;
        this.lastState = story_status_js_1.PlayStatus.Paragraph;
        story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.Paragraph, 'onAudioEnded()', completedIndex, this.queue.length);
        if (this.enabled) {
            this.playCurrent();
        }
    }
    start() {
        let readyIndex = -1;
        for (let i = 0; i < this.queue.length; i++) {
            if (this.queue[i].audioUrl && this.queue[i].status === 'ready') {
                readyIndex = i;
                break;
            }
        }
        if (readyIndex >= 0) {
            this.currentIndex = readyIndex;
            const prev = this.lastState;
            this.lastState = story_status_js_1.PlayStatus.StartPlaying;
            story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.StartPlaying, 'start()', readyIndex, this.queue.length);
            this.playCurrent();
        }
        else if (this.queue.length > 0 && this.queue[0].audioUrl) {
            const prev = this.lastState;
            this.lastState = story_status_js_1.PlayStatus.StartPlaying;
            story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.StartPlaying, 'start()');
            this.playCurrent();
        }
    }
    pause() {
        this.enabled = false;
        this.pausedWhilePlaying = this.isPlaying;
        const ct = this.bgAudioManager.currentTime;
        this.pauseTime = ct != null ? ct : null;
        this.bgAudioManager.pause();
        logger_js_1.logger.info('AudioQueueManager', 'pause', {
            pausedWhilePlaying: this.pausedWhilePlaying,
            pauseTime: this.pauseTime
        });
    }
    resume() {
        this.enabled = true;
        if (this.stoppedByUser) {
            this.stoppedByUser = false;
            this.playCurrent();
            logger_js_1.logger.info('AudioQueueManager', 'resumeAfterStop', { index: this.currentIndex });
            return;
        }
        // Only restart from current index if audio was playing before pause
        // If it was already paused, just enable playback without resetting source
        if (this.pausedWhilePlaying) {
            let seekTo = null;
            if (this.bgAudioManager) {
                // Restore playback position if available
                if (this.pauseTime != null) {
                    seekTo = this.pauseTime;
                    this.bgAudioManager.seek(this.pauseTime);
                    this.pauseTime = null;
                }
                this.bgAudioManager.play();
            }
            this.isPlaying = true;
            logger_js_1.logger.info('AudioQueueManager', 'resumeWithSeek', {
                seekTo
            });
        }
        else {
            logger_js_1.logger.info('AudioQueueManager', 'resumeWithoutSeek', {
                playCurrent: true
            });
            this.playCurrent();
        }
        this.pausedWhilePlaying = false;
        // Reset pause time regardless
        this.pauseTime = null;
    }
    reset() {
        if (this.bgAudioManager) {
            try {
                this.bgAudioManager.stop();
            }
            catch (e) {
                logger_js_1.logger.warn('AudioQueue', 'reset bg stop failed', e);
            }
        }
        if (this.preloadedContext) {
            try {
                this.preloadedContext.stop();
            }
            catch (e) {
                logger_js_1.logger.warn('AudioQueue', 'reset preload stop failed', e);
            }
        }
        this.queue = [];
        this.currentIndex = 0;
        this.isPlaying = false;
        this.generationComplete = false;
        this.pausedWhilePlaying = false;
        this.enabled = true;
        this.pauseTime = null;
        this.firstAudioPlayedTime = 0;
        this.stoppedByUser = false;
    }
    destroy() {
        this.destroyed = true;
        this.reset();
        if (this.bgAudioManager) {
            try {
                if (this.boundOnEnded)
                    this.bgAudioManager.offEnded(this.boundOnEnded);
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy offEnded', e);
            }
            try {
                if (this.boundOnPlay)
                    this.bgAudioManager.offPlay(this.boundOnPlay);
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy offPlay', e);
            }
            try {
                if (this.boundOnPause)
                    this.bgAudioManager.offPause(this.boundOnPause);
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy offPause', e);
            }
            try {
                if (this.boundOnStop)
                    this.bgAudioManager.offStop(this.boundOnStop);
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy offStop', e);
            }
            try {
                if (this.boundOnTimeUpdate)
                    this.bgAudioManager.offTimeUpdate(this.boundOnTimeUpdate);
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy offTimeUpdate', e);
            }
        }
        this.bgAudioManager = null;
        if (this.preloadedContext) {
            try {
                this.preloadedContext.destroy();
            }
            catch (e) {
                logger_js_1.logger.info('AudioQueue', 'destroy preload', e);
            }
            this.preloadedContext = null;
        }
    }
    setStoryId(storyId) {
        this.storyId = storyId;
    }
    setStoryTitle(title) {
        this.storyTitle = title;
    }
    setBgmVolume(volume) {
        if (this.preloadedContext) {
            this.preloadedContext.volume = volume;
        }
    }
    setPlaybackSpeed(speed) {
        if (this.bgAudioManager) {
            try {
                this.bgAudioManager.playbackRate = speed;
            }
            catch (e) {
                logger_js_1.logger.warn('AudioQueueManager', 'setPlaybackSpeed failed', e);
            }
        }
    }
    getCurrentIndex() {
        return this.currentIndex;
    }
    play() {
        this.start();
    }
    reEnable() {
        this.enabled = true;
    }
    getQueueStatus() {
        return {
            total: this.queue.length,
            current: this.currentIndex,
            ready: this.queue.filter(q => q.status === 'ready').length,
            isPlaying: this.isPlaying
        };
    }
    getItemText(index) {
        const item = this.queue.find(q => q.index === index);
        return item?.text;
    }
    getPlayableCount() {
        return this.queue.filter(q => q.status === 'ready').length;
    }
    getAllAudioUrls() {
        return this.queue.filter(q => q.audioUrl).map(q => q.audioUrl);
    }
    markGenerationComplete() {
        this.generationComplete = true;
        if (this.currentIndex >= this.queue.length && !this.isPlaying) {
            this.callbacks?.onAllComplete?.();
            const prev = this.lastState;
            this.lastState = story_status_js_1.PlayStatus.Complete;
            story_status_js_1.StatusLogger.play(prev, story_status_js_1.PlayStatus.Complete, 'markGenerationComplete()', this.queue.length, this.queue.length);
        }
    }
}
exports.AudioQueueManager = AudioQueueManager;
AudioQueueManager.COVER_URL = 'https://636c-cloud1-0guiskpadbfb2681-1422354745.tcb.qcloud.la/cover/icon.jpg';
