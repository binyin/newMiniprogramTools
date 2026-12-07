"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MakeStoryController = exports.MakeStoryStatus = void 0;
/**
 * MakeStoryController = 纯门面，Page 层唯一交互点，所有调用直接透传
 *
 * 职责:
 *   1. 存储用户凭证 (openid, token)
 *   2. 所有公开方法直接透传给 StorySessionManager
 *   3. 提供 updateCallbacks 供 Page 层重绑回调
 *
 * 禁止:
 *   - 不得包含任何业务逻辑
 *   - 不得直接与 ASR、LLM、TTS 或音频模块交互
 *
 * 协作方:
 *   - StorySessionManager → 唯一依赖，所有调用透传给它
 *   - IndexLogic → 被它实例化和调用
 */
const session_manager_1 = require("./session-manager");
var story_types_js_1 = require("./story.types.js");
Object.defineProperty(exports, "MakeStoryStatus", { enumerable: true, get: function () { return story_types_js_1.MakeStoryStatus; } });
class MakeStoryController {
    constructor(callbacks) {
        this._openid = '';
        this._token = '';
        this.manager = new session_manager_1.StorySessionManager(callbacks);
    }
    setCredentials(openid, token) {
        this._openid = openid;
        this._token = token;
    }
    updateCallbacks(callbacks) {
        this.manager.updateCallbacks(callbacks);
    }
    async preload(openid, token) {
        await this.manager.preload(openid, token);
    }
    getStatus() {
        return this.manager.getStatus();
    }
    getAudioUrls() {
        return this.manager.getAudioUrls();
    }
    getIsPlaying() {
        return this.manager.getIsPlaying();
    }
    getPlayingStoryId() {
        return this.manager.getPlayingStoryId();
    }
    updateSpeed(speed) {
        this.manager.updateSpeed(speed);
    }
    updateBgmRatio(ratio) {
        this.manager.updateBgmRatio(ratio);
    }
    async start() {
        await this.manager.startRecording(this._openid, this._token);
    }
    async makeStory(prompt, openid, token, options) {
        const oid = openid || this._openid;
        const tok = token || this._token;
        await this.manager.makeStory(prompt, oid, tok, options);
    }
    getActiveSession() {
        return this.manager.getActiveSession();
    }
    getLastPrompt() {
        return this.manager.getLastPrompt();
    }
    getStoredSharePrompt() {
        return wx.getStorageSync('share_local_prompt') || null;
    }
    saveStoredSharePrompt(text) {
        const trimmed = (text || '').trim();
        if (trimmed) {
            wx.setStorageSync('share_local_prompt', trimmed);
            console.log('[Controller]', 'SaveStoredSharePrompt', { textLength: trimmed.length });
        }
        else {
            wx.removeStorageSync('share_local_prompt');
            console.log('[Controller]', 'ClearStoredSharePrompt', { reason: 'empty_input' });
        }
    }
    stop() {
        this.manager.stopRecording();
    }
    cancel() {
        this.manager.cancelRecording();
    }
    pause() {
        this.manager.pause();
    }
    resume() {
        this.manager.resume();
    }
    playStory(story) {
        this.manager.playStory(story);
    }
    /**
     * 运行时切换角色 (settings 页面调用)
     * 链路: MakeStoryController → StorySessionManager.applyVoiceConfig(roleId) → activeSession.player
     * 行为:
     *   - 解析 roleId 拿 {voice, customVoiceUri}
     *   - 写 storage 持久化
     *   - 有 active session: 暂停 + 原子切 provider + 清 i 之后 + 从 i 重派发
     *   - 无 active session: 仅写 storage, 下次 playStory 生效
     */
    applyVoiceConfig(roleId) {
        return this.manager.applyVoiceConfig(roleId);
    }
    destroy() {
        this.manager.destroy();
    }
}
exports.MakeStoryController = MakeStoryController;
