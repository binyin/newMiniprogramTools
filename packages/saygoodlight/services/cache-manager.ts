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
import { logger } from '../utils/logger.js'

export class CacheManager {
  private static readonly MAX_HISTORY = 5
  private static readonly AUDIO_CACHE_DIR = 'audio_cache'
  private static readonly STORY_AUDIO_DIR = 'audio_stories'

  static getAudioCacheDir(): string {
    return `${(wx as any).env.USER_DATA_PATH}/${this.AUDIO_CACHE_DIR}`
  }

  static getStoryAudioDir(storyId: string): string {
    return `${(wx as any).env.USER_DATA_PATH}/${this.STORY_AUDIO_DIR}/${storyId}`
  }

  static getStoryAudioPath(storyId: string, index: number): string {
    return `${this.getStoryAudioDir(storyId)}/${index}.mp3`
  }

  /**
   * 把 ArrayBuffer 存到 story 音频目录, 返回相对路径 (供 audioManager 拼接 USER_DATA_PATH)
   */
  static async saveAudioBuffer(arrayBuf: ArrayBuffer, storyId: string, index: number): Promise<string> {
    const storyDir = this.getStoryAudioDir(storyId)
    const localPath = `${storyDir}/${index}.mp3`
    const fs = (wx as any).getFileSystemManager()
    logger.info('CacheManager', 'SaveAudioBuffer', { storyId, index, byteLength: arrayBuf.byteLength, localPath })
    try {
      fs.mkdirSync(storyDir, true)
    } catch (e: any) {
      const errMsg = (e && (e.errMsg || e.message)) || ''
      if (!(typeof errMsg === 'string' && errMsg.includes('already exists'))) {
        logger.error('CacheManager', 'mkdir failed', e, { storyDir })
        throw e
      }
    }
    await new Promise<void>((resolve, reject) => {
      fs.writeFile({
        filePath: localPath,
        data: arrayBuf,
        success: () => resolve(),
        fail: (err: any) => reject(err)
      })
    })
    return localPath
  }

  static initCacheDirs(): void {
    const wxAny = (wx as any)
    const fs = wxAny.getFileSystemManager()
    if (!fs) return

    try {
      fs.mkdir({ dirPath: this.getAudioCacheDir(), recursive: true })
    } catch (e) {
      logger.warn('CacheManager', 'initCacheDirs failed', e)
    }
  }

  static getHistoryFromStorage(): Array<{storyId: string, title: string, cover: string}> {
    return (wx as any).getStorageSync('storyHistory') || []
  }

  private static getKeepStoryIds(): string[] {
    const history = this.getHistoryFromStorage()
    return history.map(h => h.storyId).filter(Boolean).slice(0, this.MAX_HISTORY)
  }

  static saveHistoryToStorage(history: Array<{title: string, cover: string}>): void {
    (wx as any).setStorageSync('storyHistory', history.slice(0, this.MAX_HISTORY))
  }

  static saveStoryToHistory(story: {
    storyId: string
    title: string
    cover: string
    paragraphs: string[]
    audioUrls: string[]
    status?: string
  }): void {
    const history = this.getHistoryFromStorage()
    const existingIndex = history.findIndex(h => h.storyId === story.storyId)
    
    if (existingIndex >= 0) {
      history[existingIndex] = story
    } else {
      history.unshift(story)
    }
    
    this.saveHistoryToStorage(history)
  }

  static updateStoryInHistory(storyId: string, updates: { audioUrls?: string[], status?: string }): void {
    const history = this.getHistoryFromStorage()
    const storyIndex = history.findIndex(h => h.storyId === storyId)
    
    if (storyIndex >= 0) {
      history[storyIndex] = { ...history[storyIndex], ...updates }
      this.saveHistoryToStorage(history)
    }
  }

  static async cleanStoryAudioCache(keepStoryIds: string[]): Promise<void> {
    const wxAny = (wx as any)
    const fs = wxAny.getFileSystemManager()
    const baseDir = `${(wx as any).env.USER_DATA_PATH}/${this.STORY_AUDIO_DIR}`

    try {
      const exists = await fs.access({ path: baseDir }).then(() => true).catch(() => false)
      if (!exists) return

      const dirs = await fs.readdir({ dirPath: baseDir })
      for (const dir of dirs) {
        if (!keepStoryIds.includes(dir)) {
          await fs.rmdir({ dirPath: `${baseDir}/${dir}`, recursive: true }).catch(() => {})
        }
      }
    } catch (e: any) {
      logger.warn('CacheManager', 'cleanStoryAudioCache failed', { error: e?.message })
    }
  }

  static async cleanAllCache(extraKeepIds?: string[]): Promise<void> {
    const keepIds = this.getKeepStoryIds()
    if (extraKeepIds) {
      for (const id of extraKeepIds) {
        if (!keepIds.includes(id)) keepIds.push(id)
      }
    }
    await this.cleanStoryAudioCache(keepIds)
  }
}
