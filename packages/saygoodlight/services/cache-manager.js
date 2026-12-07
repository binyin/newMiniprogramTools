"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CacheManager = void 0;
/**
 * CacheManager = 纯静态工具，文件系统音频缓存+历史持久化
 *
 * 职责:
 *   1. 管理音频缓存目录 (audio_cache) 和故事音频目录 (audio_stories)
 *   2. 故事历史持久化 (wx.setStorageSync)，最多保留 MAX_HISTORY=5 条
 *   3. 自动清理过期缓存文件
 *   4. 提供历史读取/删除/更新接口
 *
 * 禁止:
 *   - 不得执行网络调用
 *   - 不得执行 TTS、LLM、ASR
 *   - 不得管理音频播放或会话生命周期
 *   - 不得持有可变实例状态（全静态）
 *
 * 协作方:
 *   - StorySession → 调用它存取音频文件
 *   - IndexLogic → 调用它读写历史记录
 */
const logger_js_1 = require("../utils/logger.js");
class CacheManager {
    static getAudioCacheDir() {
        return `${wx.env.USER_DATA_PATH}/${this.AUDIO_CACHE_DIR}`;
    }
    static getStoryAudioDir(storyId) {
        return `${wx.env.USER_DATA_PATH}/${this.STORY_AUDIO_DIR}/${storyId}`;
    }
    static getStoryAudioPath(storyId, index) {
        return `${this.getStoryAudioDir(storyId)}/${index}.mp3`;
    }
    /**
     * 把 ArrayBuffer 存到 story 音频目录, 返回相对路径 (供 audioManager 拼接 USER_DATA_PATH)
     */
    static async saveAudioBuffer(arrayBuf, storyId, index) {
        const storyDir = this.getStoryAudioDir(storyId);
        const localPath = `${storyDir}/${index}.mp3`;
        const fs = wx.getFileSystemManager();
        logger_js_1.logger.info('CacheManager', 'SaveAudioBuffer', { storyId, index, byteLength: arrayBuf.byteLength, localPath });
        try {
            fs.mkdirSync(storyDir, true);
        }
        catch (e) {
            const errMsg = (e && (e.errMsg || e.message)) || '';
            if (!(typeof errMsg === 'string' && errMsg.includes('already exists'))) {
                logger_js_1.logger.error('CacheManager', 'mkdir failed', e, { storyDir });
                throw e;
            }
        }
        await new Promise((resolve, reject) => {
            fs.writeFile({
                filePath: localPath,
                data: arrayBuf,
                success: () => resolve(),
                fail: (err) => reject(err)
            });
        });
        return localPath;
    }
    static initCacheDirs() {
        const wxAny = wx;
        const fs = wxAny.getFileSystemManager();
        if (!fs)
            return;
        try {
            fs.mkdir({ dirPath: this.getAudioCacheDir(), recursive: true });
        }
        catch (e) {
            logger_js_1.logger.warn('CacheManager', 'initCacheDirs failed', e);
        }
    }
    static getHistoryFromStorage() {
        return wx.getStorageSync('storyHistory') || [];
    }
    static getKeepStoryIds() {
        const history = this.getHistoryFromStorage();
        return history.map(h => h.storyId).filter(Boolean).slice(0, this.MAX_HISTORY);
    }
    static saveHistoryToStorage(history) {
        wx.setStorageSync('storyHistory', history.slice(0, this.MAX_HISTORY));
    }
    static saveStoryToHistory(story) {
        const history = this.getHistoryFromStorage();
        const existingIndex = history.findIndex(h => h.storyId === story.storyId);
        if (existingIndex >= 0) {
            history[existingIndex] = story;
        }
        else {
            history.unshift(story);
        }
        this.saveHistoryToStorage(history);
    }
    static updateStoryInHistory(storyId, updates) {
        const history = this.getHistoryFromStorage();
        const storyIndex = history.findIndex(h => h.storyId === storyId);
        if (storyIndex >= 0) {
            history[storyIndex] = { ...history[storyIndex], ...updates };
            this.saveHistoryToStorage(history);
        }
    }
    static async cleanStoryAudioCache(keepStoryIds) {
        const wxAny = wx;
        const fs = wxAny.getFileSystemManager();
        const baseDir = `${wx.env.USER_DATA_PATH}/${this.STORY_AUDIO_DIR}`;
        try {
            const exists = await fs.access({ path: baseDir }).then(() => true).catch(() => false);
            if (!exists)
                return;
            const dirs = await fs.readdir({ dirPath: baseDir });
            for (const dir of dirs) {
                if (!keepStoryIds.includes(dir)) {
                    await fs.rmdir({ dirPath: `${baseDir}/${dir}`, recursive: true }).catch(() => { });
                }
            }
        }
        catch (e) {
            logger_js_1.logger.warn('CacheManager', 'cleanStoryAudioCache failed', { error: e?.message });
        }
    }
    static async cleanAllCache(extraKeepIds) {
        const keepIds = this.getKeepStoryIds();
        if (extraKeepIds) {
            for (const id of extraKeepIds) {
                if (!keepIds.includes(id))
                    keepIds.push(id);
            }
        }
        await this.cleanStoryAudioCache(keepIds);
    }
}
exports.CacheManager = CacheManager;
CacheManager.MAX_HISTORY = 5;
CacheManager.AUDIO_CACHE_DIR = 'audio_cache';
CacheManager.STORY_AUDIO_DIR = 'audio_stories';
