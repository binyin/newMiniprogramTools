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
import { logger } from '../utils/logger.js'
import { setAuthToken } from '../runtime/state.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'
import { getCachedApiKey, preloadApiKey } from './api-key'
import { createTTSProvider } from './tts/factory'
import { TTSError, type TtsProviderType } from './tts/types'

export type TtsProvider = 'cloud' | 'api'
export type CloudTtsFunction = 'edge-tts-proxy'

export interface TtsConfig {
  provider: TtsProvider
  cloudFunction: CloudTtsFunction
  model: string
  voice: string
  speed: number
  responseFormat: string
  customVoiceUri?: string
}

export interface TtsCallbacks {
  onAudioReady?: (audioUrl: string, index: number) => void
  onError?: (error: string) => void
}

const TTS_BASE = 'https://api.siliconflow.cn'
const DEFAULT_CONFIG: TtsConfig = {
  provider: 'cloud',
  cloudFunction: 'edge-tts-proxy',
  model: 'FunAudioLLM/CosyVoice2-0.5B',
  voice: 'zh-CN-XiaoxiaoNeural',
  speed: 1.0,
  responseFormat: 'mp3'
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export interface TtsTask {
  index: number
  text: string
  storyId: string
  resolve: (url: string) => void
  reject: (e: Error) => void
}

export class TtsService {
  private config: TtsConfig
  private callbacks: TtsCallbacks
  private storyId: string = ''
  private taskQueue: TtsTask[] = []
  private runningCount: number = 0
  private maxConcurrent: number = 3
  private isProcessing: boolean = false
  private pendingIndices: Set<number> = new Set()

  constructor(callbacks?: TtsCallbacks, config?: Partial<TtsConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.callbacks = callbacks || {}
  }

  setConfig(config: Partial<TtsConfig>): void {
    this.config = { ...this.config, ...config }
  }

  getConfig(): TtsConfig {
    return { ...this.config }
  }

  getCloudFunctionName(): string {
    return this.config.cloudFunction || ''
  }

  setCallbacks(callbacks: TtsCallbacks): void {
    this.callbacks = callbacks
  }

  setStoryId(id: string): void {
    this.storyId = id
  }

  async preloadOne(text: string, index: number, storyId: string): Promise<string> {
    if (this.pendingIndices.has(index)) {
      logger.info('TTS', 'PreloadOne_SkippedDuplicate', { index, storyId })
      return Promise.reject(new Error('skipped_duplicate'))
    }
    this.pendingIndices.add(index)
    this.storyId = storyId
    logger.info('TTS', 'PreloadOne_Queued', { index, storyId, textLength: text.length, queueSize: this.taskQueue.length })

    return new Promise((resolve, reject) => {
      this.taskQueue.push({ index, text, storyId, resolve, reject })
      this.processQueue()
    })
  }

  clearPending(): void {
    const taskCount = this.taskQueue.length
    logger.info('TTS', 'ClearPending', { taskCount, storyId: this.storyId })
    this.pendingIndices.clear()
    while (this.taskQueue.length > 0) {
      const task = this.taskQueue.shift()
      if (task) task.reject(new Error('cancelled'))
    }
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return
    this.isProcessing = true

    while (this.taskQueue.length > 0 && this.runningCount < this.maxConcurrent) {
      const task = this.taskQueue.shift()
      if (!task) break

      this.runningCount++
      const { index, text, storyId, resolve, reject } = task
      logger.info('TTS', 'ProcessQueue_Start', { index, storyId, textLength: text.length, runningCount: this.runningCount, queueRemaining: this.taskQueue.length })

      this.executeConvert(text, index, storyId)
        .then((url) => {
          logger.info('TTS', 'ProcessQueue_Success', { index, storyId, url })
          resolve(url)
          this.callbacks.onAudioReady?.(url, index)
        })
        .catch((e: any) => {
          logger.error('TTS', 'ProcessQueue_Failed', new Error(e.message), { index, storyId })
          reject(e)
        })
        .finally(() => {
          this.runningCount--
          this.pendingIndices.delete(task.index)
          this.processQueue()
        })
    }

    this.isProcessing = false
  }

  private async executeConvert(text: string, index: number, storyId: string): Promise<string> {
    logger.info('TTS', 'ExecuteConvert', {
      index, storyId, provider: this.config.provider,
      voice: this.config.voice, speed: this.config.speed,
      customVoiceUri: this.config.customVoiceUri
    })

    try {
      return await this.executeConvertCore(text, index, storyId)
    } catch (e: any) {
      if (this.shouldFallbackCustomVoice(e)) {
        return this.fallbackToDefaultVoice(text, index, storyId, e)
      }
      if (this.config.provider === 'cloud' && this.isTokenExpired(e)) {
        return this.refreshTokenAndRetry(text, index, storyId)
      }
      throw e
    }
  }

  private shouldFallbackCustomVoice(e: any): boolean {
    if (!this.config.customVoiceUri) return false
    if (!(e instanceof TTSError)) return false
    if (e.provider !== 'siliconflow') return false
    const status = e.httpStatus
    return status === 400 || status === 403 || status === 404
  }

  private async fallbackToDefaultVoice(
    text: string, index: number, storyId: string, lastErr: TTSError
  ): Promise<string> {
    logger.warn('TTS', 'CustomVoice_FallbackToDefault', {
      index, storyId,
      failedVoiceUri: this.config.customVoiceUri,
      httpStatus: lastErr.httpStatus,
      reason: 'inaccessible custom voice (likely private to original owner)'
    })
    const saved = this.config.customVoiceUri
    this.config.customVoiceUri = undefined
    try {
      return await this.executeConvertCore(text, index, storyId)
    } finally {
      this.config.customVoiceUri = saved
    }
  }

  private async executeConvertCore(text: string, index: number, storyId: string): Promise<string> {
    const provider = createTTSProvider(this.config, {
      getApiKey: async (p: TtsProviderType) => {
        if (p === 'siliconflow') {
          let key = getCachedApiKey('siliconflow')
          if (!key) key = await preloadApiKey('siliconflow')
          return key
        }
        return null
      }
    })

    const voice = this.config.customVoiceUri || this.config.voice
    const result = await provider.synthesize({ text, voice, speed: this.config.speed })

    logger.info('TTS', 'ExecuteConvert_ProviderDone', {
      index, storyId, provider: result.provider, voiceKind: result.voiceKind,
      voiceUsed: result.voiceUsed, bytes: result.bytes, durationMs: result.durationMs, attempt: result.attempt
    })

    return this.saveAudioBuffer(result.audio, storyId, index)
  }

  private isTokenExpired(e: any): boolean {
    const msg = e?.message || String(e)
    return msg.includes('token 无效') || msg.includes('token已过期') || msg.includes('UNAUTHORIZED')
  }

  private async refreshTokenAndRetry(text: string, index: number, storyId: string): Promise<string> {
    try {
      logger.info('TTS', 'refreshing auth token for retry', { index, storyId })
      await sleep(400)
      const authResult = await (wx as any).cloud.callFunction({ name: 'getAuth', data: {} })
      const authData = authResult.result || {}
      if (authData.code === 0) {
        setAuthToken(authData.token)
        logger.info('TTS', 'token refreshed, retrying', { index, storyId })
        return await this.executeConvertCore(text, index, storyId)
      }
      throw new Error(`getAuth failed: code=${authData.code}`)
    } catch (refreshErr) {
      logger.error('TTS', 'token refresh failed', refreshErr, { index, storyId })
      throw refreshErr
    }
  }

  private async saveAudioBuffer(arrayBuf: ArrayBuffer, storyId: string, index: number): Promise<string> {
    const storyDir = `${(wx as any).env.USER_DATA_PATH}/audio_stories/${storyId}`
    const localPath = `${storyDir}/${index}.mp3`
    const fs = (wx as any).getFileSystemManager()
    logger.info('TTS', 'SaveAudioBuffer', { storyId, index, byteLength: arrayBuf.byteLength, localPath })
    try {
      fs.mkdirSync(storyDir, true)
    } catch (e: any) {
      const errMsg = (e && (e.errMsg || e.message)) || ''
      if (typeof errMsg === 'string' && errMsg.includes('already exists')) {
        logger.debug('TTS', 'directory already exists, continue', { storyDir })
      } else {
        logger.error('TTS', 'failed to create directory', e, { storyDir })
        throw e
      }
    }
    await new Promise<void>((resolve, reject) => {
      fs.writeFile({
        filePath: localPath,
        data: arrayBuf,
        success: () => resolve(),
        fail: reject
      })
    })
    return localPath
  }

  async convertBatch(paragraphs: string[], storyId: string): Promise<string[]> {
    const results: string[] = []
    for (let i = 0; i < paragraphs.length; i++) {
      try {
        const audioUrl = await this.preloadOne(paragraphs[i], i, storyId)
        results[i] = audioUrl
      } catch (e: any) {
        // 失败由调用方处理
      }
    }
    return results
  }
}
