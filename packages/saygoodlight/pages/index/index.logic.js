"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IndexLogic = exports.TOUCH_CONSTANTS = void 0;
const logger_1 = require("../../utils/logger");
const state_js_1 = require("../../runtime/state.js");
const messages_1 = require("../../utils/messages");
const toast_handler_1 = require("../../services/toast-handler");
const rate_limit_handler_1 = require("../../utils/rate-limit-handler");
exports.TOUCH_CONSTANTS = {
    LONG_PRESS_DURATION_MS: 320,
    SHORT_PRESS_MAX_MS: 400,
    CANCEL_THRESHOLD_PX: 80
};
const DEFAULT_COVER = 'https://images.unsplash.com/photo-1502134249126-9f3755a50d78?w=500';
class IndexLogic {
    static getDefaultData() {
        return {
            isPlaying: false,
            isSettingsOpen: false,
            isHistoryOpen: false,
            currentTime: 0,
            duration: 0,
            progress: 0,
            storyTitle: '宇宙小探险',
            storyCover: DEFAULT_COVER,
            chapterInfo: '第4章节',
            playbackSpeed: 1.0,
            bgmRatio: 30,
            darkMode: true,
            autoFadeMinutes: 30,
            formattedCurrentTime: '0:00',
            formattedDuration: '0:00',
            isRecording: false,
            isLoading: false,
            voiceText: '',
            currentParagraphText: '',
            storyHistory: [],
            currentHistoryIndex: -1,
            countdownHint: '',
            fadeOpacity: 0.5,
            authLoadingBlocks: []
        };
    }
    static getInitialSettings() {
        const settings = this.loadSettings();
        return {
            playbackSpeed: settings.playbackSpeed,
            bgmRatio: settings.bgmRatio,
            darkMode: settings.darkMode,
            autoFadeMinutes: settings.autoFadeMinutes
        };
    }
    static getInitialHistory() {
        return this.loadHistory();
    }
    static getChapterInfo(audioUrls) {
        return audioUrls.length > 1 ? `共 ${audioUrls.length} 段` : '正在播放';
    }
    static buildPlayData(story) {
        return {
            storyTitle: story.title,
            storyCover: story.cover,
            chapterInfo: this.getChapterInfo(story.audioUrls),
            isLoading: false
        };
    }
    static addToHistory(story) {
        const wxAny = wx;
        const history = wxAny.getStorageSync('storyHistory') || [];
        const newHistory = history.filter(item => item.storyId !== story.storyId);
        newHistory.unshift({ storyId: story.storyId, title: story.title, cover: story.cover, paragraphs: story.paragraphs, audioUrls: story.audioUrls });
        wxAny.setStorageSync('storyHistory', newHistory.slice(0, 5));
        return newHistory.slice(0, 5);
    }
    static loadHistory() {
        return wx.getStorageSync('storyHistory') || [];
    }
    static saveLastPlayedIndex(index) {
        wx.setStorageSync('lastPlayedIndex', index);
    }
    static loadSettings() {
        const wxAny = wx;
        return {
            playbackSpeed: wxAny.getStorageSync('playbackSpeed') || 1.0,
            bgmRatio: wxAny.getStorageSync('bgmRatio') || 30,
            darkMode: wxAny.getStorageSync('darkMode'),
            autoFadeMinutes: wxAny.getStorageSync('autoFadeMinutes') || 30
        };
    }
    static savePlaybackSpeed(value) {
        ;
        wx.setStorageSync('playbackSpeed', value);
    }
    static saveBgmRatio(value) {
        ;
        wx.setStorageSync('bgmRatio', value);
    }
    static saveDarkMode(value) {
        ;
        wx.setStorageSync('darkMode', value);
    }
    static saveAutoFadeMinutes(value) {
        ;
        wx.setStorageSync('autoFadeMinutes', value);
    }
    static getAutoFadeValue(index) {
        return [15, 30, 45, 60][index];
    }
    static buildToggleHistoryData(isOpen) {
        return { isHistoryOpen: isOpen };
    }
    static buildSleepDisplayContent(state) {
        const { isRecording, isLoading, voiceText, currentParagraphText, chapterInfo, statusText, displayTitle } = state;
        if (displayTitle && statusText) {
            return `${displayTitle} ${statusText}`;
        }
        if (statusText) {
            return statusText;
        }
        if (currentParagraphText) {
            return currentParagraphText;
        }
        if (isRecording) {
            return voiceText || '正在聆听...';
        }
        if (isLoading) {
            return '正在准备故事...';
        }
        if (chapterInfo) {
            return chapterInfo;
        }
        return '空白处长按开始说话';
    }
    static extractStoryTitle(input) {
        if (!input)
            return '';
        let text = input.trim();
        const prefixes = ['讲一个', '我想听', '给我讲个', '说一个', '讲个', '来一个', '给我讲', '说个', '讲一下'];
        const suffixes = ['的故事吧', '的故事', '听听', '吧'];
        for (const prefix of prefixes) {
            if (text.startsWith(prefix)) {
                text = text.substring(prefix.length);
                break;
            }
        }
        for (const suffix of suffixes) {
            if (text.endsWith(suffix)) {
                text = text.substring(0, text.length - suffix.length);
                break;
            }
        }
        return text.substring(0, 5) || '精彩故事';
    }
    static getPageData() {
        return {
            ...IndexLogic.getDefaultData(),
            recordingActive: false,
            showCancelHint: false,
            showWaveform: false,
            rippleX: 0,
            rippleY: 0,
            showAutoPlayNext: false,
            sleepDisplayContent: '',
            isVip: false,
            expireTime: '',
            redeemCode: '',
            membershipText: '普通用户',
            statusText: '空白处长按开始说话',
            displayTitle: 'Panda睡前故事'
        };
    }
    static getCallbackConfig(page) {
        const toast = new toast_handler_1.ToastHandler(page);
        let generatingTimer = null;
        const clearGeneratingTimer = () => {
            if (generatingTimer) {
                clearTimeout(generatingTimer);
                generatingTimer = null;
            }
        };
        const scheduleGenerating = () => {
            clearGeneratingTimer();
            generatingTimer = setTimeout(() => {
                generatingTimer = null;
                toast.showGenerating();
            }, 2000);
        };
        return {
            onAsrFinalResult: (text) => {
                if (text && text.length >= 7) {
                    scheduleGenerating();
                }
            },
            onTextUpdate: (t) => {
                toast.clearProgressOnly();
                page.setData({ voiceText: t, statusText: t || '正在聆听...' });
            },
            onParagraphGenerated: (para) => {
                clearGeneratingTimer();
                toast.clearProgressOnly();
                if (!page.data.isPlaying && para) {
                    page.setData({ fadeOpacity: 0, statusText: '' });
                    setTimeout(() => {
                        page.setData({ currentParagraphText: para, fadeOpacity: 0.5 });
                    }, 300);
                }
            },
            onAudioReady: (_, i) => {
                page.setData({ chapterInfo: `已加载 ${i + 1} 段` });
            },
            onFirstAudioReady: () => {
                clearGeneratingTimer();
                toast.clearProgressOnly();
                page.setData({ isLoading: false, isPlaying: true, statusText: '' });
            },
            onPlayStart: (text) => {
                clearGeneratingTimer();
                toast.clearProgressOnly();
                const title = IndexLogic.extractStoryTitle(page.data.voiceText || '');
                page.setData({
                    statusText: '',
                    fadeOpacity: 0
                });
                setTimeout(() => {
                    page.setData({
                        currentParagraphText: text,
                        displayTitle: title || page.data.displayTitle,
                        fadeOpacity: 0.5
                    });
                }, 300);
            },
            onTimeUpdate: (currentTime, duration) => {
                const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
                page.setData({ progress, currentTime, duration });
            },
            onStoryComplete: (title, audioUrls, storyId, paragraphs) => {
                const storyTitle = IndexLogic.extractStoryTitle(page.data.voiceText || '');
                toast.showTitle(storyTitle);
                const newHistory = IndexLogic.addToHistory({
                    storyId: storyId || 'story_' + Date.now(),
                    title: storyTitle,
                    cover: DEFAULT_COVER,
                    paragraphs: paragraphs || [],
                    audioUrls: audioUrls || []
                });
                const lastIndex = newHistory.length - 1;
                IndexLogic.saveLastPlayedIndex(lastIndex);
            },
            onAllComplete: () => {
                toast.clearProgressOnly();
                const audioUrls = page.controller?.getAudioUrls() || [];
                const history = IndexLogic.loadHistory();
                if (history.length > 0 && audioUrls.length > history[0].audioUrls.length) {
                    history[0].audioUrls = audioUrls;
                    wx.setStorageSync('storyHistory', history);
                    page.setData({ storyHistory: history });
                }
                page.setData({
                    isPlaying: false,
                    chapterInfo: '播放完成',
                    currentHistoryIndex: 0,
                    statusText: '',
                    progress: 0,
                    showAutoPlayNext: page.autoPlayNextEnabled && history.length > 1
                });
            },
            onError: (e) => {
                clearGeneratingTimer();
                logger_1.logger.info('IndexLogic', 'OnError', { error: e, hasActiveSession: !!page.controller?.getStatus() });
                toast.showError(e || messages_1.Messages.story.failed);
                page.setData({
                    isLoading: false,
                    isRecording: false,
                    recordingActive: false,
                    showWaveform: false,
                    showCancelHint: false,
                });
                IndexLogic.updateSleepDisplay(page);
            },
            onStoryInterrupted: () => {
                clearGeneratingTimer();
                toast.clearProgressOnly();
                const newRecordingStarting = !!page.isRecordingStarted;
                logger_1.logger.info('IndexLogic', 'OnStoryInterrupted', {
                    currentParagraphText: page.data.currentParagraphText,
                    newRecordingStarting
                });
                const stateUpdate = {
                    currentParagraphText: '',
                    isPlaying: false,
                    displayTitle: 'Panda睡前故事',
                    progress: 0,
                    chapterInfo: '',
                };
                if (!newRecordingStarting) {
                    stateUpdate.recordingActive = false;
                    stateUpdate.showWaveform = false;
                    stateUpdate.isRecording = false;
                    stateUpdate.isLoading = false;
                }
                page.setData(stateUpdate);
                IndexLogic.updateSleepDisplay(page);
            }
        };
    }
    static updateSleepDisplay(page) {
        const state = {
            isRecording: page.data.isRecording,
            isLoading: page.data.isLoading,
            voiceText: page.data.voiceText,
            currentParagraphText: page.data.currentParagraphText,
            chapterInfo: page.data.chapterInfo,
            statusText: page.data.statusText,
            displayTitle: page.data.displayTitle
        };
        const content = IndexLogic.buildSleepDisplayContent(state);
        page.setData({ sleepDisplayContent: content });
    }
    static getInitialPageData(page) {
        return {
            ...IndexLogic.getInitialSettings(),
            storyHistory: IndexLogic.getInitialHistory()
        };
    }
    static getMembershipStatus() {
        const users = wx.getStorageSync('users') || {};
        const isVip = users.expire_time && users.expire_time > Date.now();
        const expireTime = isVip ? new Date(users.expire_time).toISOString().split('T')[0] : '';
        return {
            isVip: isVip || false,
            expireTime: expireTime,
            membershipText: isVip ? `会员(有效期至${expireTime})` : '普通用户'
        };
    }
    static handleTouchStart(page, e) {
        const touch = e.touches[0];
        page.touchStartX = touch.clientX;
        page.touchStartY = touch.clientY;
        page.touchStartTime = Date.now();
        page.isRecordingStarted = false;
        page.setData({ rippleX: touch.clientX, rippleY: touch.clientY });
    }
    static async handleLongPressTrigger(page) {
        const touchDuration = Date.now() - (page.touchStartTime || 0);
        if (!page.isTouchActive) {
            logger_1.logger.info('IndexLogic', 'HandleLongPressTrigger_AbortedByTouchEnd', {
                touchDuration,
                hasController: !!page.controller
            });
            return;
        }
        IndexLogic.markRecordingStartedUI(page);
        logger_1.logger.info('IndexLogic', 'HandleLongPressTrigger', { hasController: !!page.controller, touchDuration });
        logger_1.logger.logUserAction('record_start', {
            preState: logger_1.AppState.Idle,
            postState: logger_1.AppState.Recording,
            timestamp: Date.now()
        });
        try {
            await page.controller?.start();
            logger_1.logger.info('IndexLogic', 'HandleLongPressTrigger_StartOk', {});
            if (!page.isTouchActive) {
                logger_1.logger.info('IndexLogic', 'HandleLongPressTrigger_AbortedAfterStart', {
                    touchDuration: Date.now() - (page.touchStartTime || 0)
                });
                IndexLogic.cleanupRecordingUI(page);
                page.controller?.stop();
            }
        }
        catch (e) {
            logger_1.logger.error('IndexLogic', 'HandleLongPressTrigger_StartFailed', {
                error: e?.message,
                stack: e?.stack
            });
            IndexLogic.resetRecordingUIOnError(page, e);
        }
    }
    static markRecordingStartedUI(page) {
        page.isRecordingStarted = true;
        page.setData({
            recordingActive: true,
            showCancelHint: false,
            showWaveform: true,
            isRecording: true,
            isLoading: true,
            statusText: '正在准备故事...'
        });
    }
    static cleanupRecordingUI(page) {
        page.isRecordingStarted = false;
        page.setData({
            recordingActive: false,
            showCancelHint: false,
            showWaveform: false,
            isRecording: false,
            isLoading: false,
            displayTitle: 'Panda睡前故事'
        });
    }
    static resetRecordingUIOnError(page, _e) {
        page.isRecordingStarted = false;
        page.setData({
            recordingActive: false,
            showCancelHint: false,
            showWaveform: false,
            isRecording: false,
            isLoading: false,
            statusText: '启动失败，请重试'
        });
        IndexLogic.updateSleepDisplay(page);
    }
    static handleTouchEnd(page, e) {
        clearTimeout(page.longPressTimer);
        const touchDuration = Date.now() - (page.touchStartTime || 0);
        const toast = new toast_handler_1.ToastHandler(page);
        if (page.isRecordingStarted) {
            if (page.data.showCancelHint) {
                logger_1.logger.info('IndexLogic', 'HandleTouchEnd_CancelRecording', { touchDuration, hasController: !!page.controller });
                page.controller?.cancel();
                page.setData({
                    recordingActive: false,
                    showCancelHint: false,
                    showWaveform: false,
                    isRecording: false,
                    displayTitle: 'Panda睡前故事',
                    statusText: '已取消，松手重试'
                });
            }
            else {
                logger_1.logger.info('IndexLogic', 'HandleTouchEnd_StopRecording', { touchDuration, hasController: !!page.controller });
                page.controller?.stop();
                page.setData({
                    recordingActive: false,
                    showCancelHint: false,
                    showWaveform: false,
                    isRecording: false,
                    displayTitle: 'Panda睡前故事'
                });
                toast.showProgress(messages_1.Messages.asr.listening);
            }
        }
        else {
            page.setData({ recordingActive: false, showCancelHint: false, showWaveform: false });
            if (touchDuration < 400 && !page.data.isPlaying && !page.data.currentParagraphText) {
                page.setData({ statusText: '空白处长按开始说话', displayTitle: 'Panda睡前故事' });
            }
        }
        page.isRecordingStarted = false;
        page.touchStartY = 0;
        page.touchStartX = 0;
    }
    static handleTouchMove(page, e) {
        const touch = e.touches[0];
        const deltaY = page.touchStartY - touch.clientY;
        if (!page.isRecordingStarted) {
            clearTimeout(page.longPressTimer);
        }
        page.setData({ rippleX: touch.clientX, rippleY: touch.clientY });
        if (page.isRecordingStarted) {
            if (deltaY > 80 && !page.data.showCancelHint) {
                page.setData({ showCancelHint: true });
            }
            else if (deltaY <= 80 && page.data.showCancelHint) {
                page.setData({ showCancelHint: false });
            }
        }
    }
    static resetTouchState(page) {
        page.isRecordingStarted = false;
        page.isTouchActive = false;
        page.touchStartY = 0;
        page.touchStartX = 0;
    }
    static handleTouchStartOutcome(page, e) {
        const touch = e.touches[0];
        page.touchStartX = touch.clientX;
        page.touchStartY = touch.clientY;
        page.touchStartTime = Date.now();
        page.isRecordingStarted = false;
        page.isTouchActive = true;
        page.setData({ rippleX: touch.clientX, rippleY: touch.clientY });
    }
    static handleTouchMoveOutcome(page, e) {
        const touch = e.touches[0];
        const deltaY = page.touchStartY - touch.clientY;
        const isRecording = !!page.isRecordingStarted;
        if (!isRecording) {
            clearTimeout(page.longPressTimer);
            page.longPressTimer = null;
        }
        page.setData({ rippleX: touch.clientX, rippleY: touch.clientY });
        if (isRecording) {
            if (deltaY > exports.TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX && !page.data.showCancelHint) {
                page.setData({ showCancelHint: true });
            }
            else if (deltaY <= exports.TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX && page.data.showCancelHint) {
                page.setData({ showCancelHint: false });
            }
        }
    }
    static handleTouchEndOutcome(page, _e) {
        clearTimeout(page.longPressTimer);
        page.longPressTimer = null;
        const touchDuration = Date.now() - (page.touchStartTime || 0);
        if (page.isRecordingStarted) {
            if (page.data.showCancelHint) {
                page.controller?.cancel();
                page.setData({
                    recordingActive: false, showCancelHint: false, showWaveform: false,
                    isRecording: false, displayTitle: 'Panda睡前故事', statusText: '已取消，松手重试'
                });
            }
            else {
                page.controller?.stop();
                page.setData({
                    recordingActive: false, showCancelHint: false, showWaveform: false,
                    isRecording: false, displayTitle: 'Panda睡前故事'
                });
            }
        }
        else {
            const restoredHint = touchDuration < exports.TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS
                && !page.data.isPlaying && !page.data.currentParagraphText;
            page.setData({ recordingActive: false, showCancelHint: false, showWaveform: false });
            if (restoredHint) {
                page.setData({ statusText: '空白处长按开始说话', displayTitle: 'Panda睡前故事' });
            }
        }
        IndexLogic.resetTouchState(page);
    }
    static handleTouchCancelOutcome(page) {
        clearTimeout(page.longPressTimer);
        page.longPressTimer = null;
        if (page.isRecordingStarted) {
            const outcome = page.data.showCancelHint ? 'cancel' : 'stop';
            logger_1.logger.info('Page', 'TouchCancelOutcome', { outcome, wasRecording: true });
            if (outcome === 'cancel')
                page.controller?.cancel();
            else
                page.controller?.stop();
            page.setData({
                recordingActive: false, showCancelHint: false, showWaveform: false, isRecording: false
            });
        }
        else {
            logger_1.logger.info('Page', 'TouchCancel', { wasRecording: false });
        }
        IndexLogic.resetTouchState(page);
    }
    static handleTouchCleanupOutcome(page, trigger) {
        if (!page.isRecordingStarted && !page.data.recordingActive)
            return;
        const action = trigger === 'hide' ? 'RecordingCleanupOnHide' : 'RecordingCleanupOnUnload';
        logger_1.logger.info('Page', action, {
            isRecordingStarted: page.isRecordingStarted,
            recordingActive: page.data.recordingActive
        });
        page.isRecordingStarted = false;
        page.isTouchActive = false;
        page.controller?.stop();
        page.setData({
            recordingActive: false, showCancelHint: false, showWaveform: false, isRecording: false
        });
    }
    static togglePlay(page) {
        const isPlaying = page.controller?.getIsPlaying();
        const pausedStoryId = page.controller?.getPlayingStoryId();
        if (isPlaying) {
            page.controller?.pause();
            page.setData({ isPlaying: false });
            return;
        }
        // 有暂停中的故事 → 恢复播放（仅 Paused 状态才恢复，Error/Complete 状态不执行）
        if (pausedStoryId) {
            const status = page.controller?.getStatus();
            if (status === 'paused') {
                page.controller?.resume();
                page.setData({ isPlaying: true });
            }
            return;
        }
        // 无暂停中的故事 → 播放历史第一条
        const history = IndexLogic.loadHistory();
        const storyToPlay = history[0];
        if (storyToPlay && storyToPlay.audioUrls?.length > 0) {
            page.setData(IndexLogic.buildPlayData(storyToPlay));
            page.setData({ currentHistoryIndex: 0, isPlaying: true, isLoading: true });
            IndexLogic.updateSleepDisplay(page);
            IndexLogic.saveLastPlayedIndex(0);
            page.controller?.playStory({ audioUrls: storyToPlay.audioUrls, storyId: storyToPlay.storyId, paragraphs: storyToPlay.paragraphs });
        }
        else {
            const toast = new toast_handler_1.ToastHandler(page);
            toast.showProgress(messages_1.Messages.recording.startHint);
        }
    }
    static toggleHistory(page) {
        page.setData(IndexLogic.buildToggleHistoryData(!page.data.isHistoryOpen));
    }
    static playHistoryStory(page, index) {
        const s = page.data.storyHistory[index];
        if (s && s.audioUrls?.length > 0) {
            page.setData(IndexLogic.buildPlayData(s));
            page.setData({ currentHistoryIndex: index, isPlaying: true, isLoading: true });
            IndexLogic.updateSleepDisplay(page);
            IndexLogic.saveLastPlayedIndex(index);
            page.controller?.playStory({ audioUrls: s.audioUrls, storyId: s.storyId, paragraphs: s.paragraphs });
        }
        else {
            const toast = new toast_handler_1.ToastHandler(page);
            toast.showError(messages_1.Messages.story.noAudio);
        }
    }
    static onRedeemCode(page) {
        const code = page.data.redeemCode;
        if (!code || code.length !== 12) {
            const toast = new toast_handler_1.ToastHandler(page);
            toast.showProgress(messages_1.Messages.redeem.inputHint);
            return;
        }
        wx.cloud.callFunction({
            name: 'redeemCode',
            data: { code },
            success: (res) => {
                const toast = new toast_handler_1.ToastHandler(page);
                if ((0, rate_limit_handler_1.handleRateLimit)(res.result))
                    return;
                if (res.result?.code === 0) {
                    wx.showToast({ title: messages_1.Messages.redeem.success, icon: 'success' });
                    const expireTime = res.result.expireTime;
                    page.setData({
                        isVip: true,
                        expireTime: expireTime,
                        redeemCode: '',
                        membershipText: `会员(有效期至${expireTime})`
                    });
                    const users = wx.getStorageSync('users') || {};
                    users.expire_time = new Date(expireTime).getTime();
                    wx.setStorageSync('users', users);
                    const authData = wx.getStorageSync('auth_data') || {};
                    authData.membership = {
                        ...authData.membership,
                        membership_type: 1,
                        expire_date: expireTime
                    };
                    wx.setStorageSync('auth_data', authData);
                    state_js_1.state.entitlement?.setMembership({
                        membershipType: 1,
                        level: res.result?.active_membership_level || 'standard',
                        expireDate: (res.result?.expire_date || res.result?.max_expire_date || res.result?.standard_expire_date || '').split('T')[0] || null,
                        standardExpireDate: res.result?.standard_expire_date || null,
                        maxExpireDate: res.result?.max_expire_date || null
                    });
                }
                else {
                    toast.showError(res.result?.error || messages_1.Messages.redeem.failed);
                }
            },
            fail: () => {
                const toast = new toast_handler_1.ToastHandler(page);
                toast.showError(messages_1.Messages.redeem.networkError);
            }
        });
    }
    static onAutoPlayNext(page) {
        const history = IndexLogic.loadHistory();
        if (history.length > 1) {
            const nextStory = history[1];
            page.setData({
                showAutoPlayNext: false,
                currentHistoryIndex: 1,
                isPlaying: true,
                isLoading: true
            });
            IndexLogic.updateSleepDisplay(page);
            IndexLogic.saveLastPlayedIndex(1);
            page.controller?.playStory({ audioUrls: nextStory.audioUrls, storyId: nextStory.storyId, paragraphs: nextStory.paragraphs });
        }
    }
}
exports.IndexLogic = IndexLogic;
IndexLogic.TOUCH_CONSTANTS = exports.TOUCH_CONSTANTS;
