/**
 * StorySession = 单故事容器，绑定 Generator→Player→AudioQueue 三段管线
 *
 * 职责:
 *   1. 驱动故事生成流程: LLM 生成段落 → TTS 合成音频 → AudioQueue 播放
 *   2. 管理会话状态机 (Idle→Generating→Playing→Paused→Complete/Error)
 *   3. 段落到达时协调 Generator/Player/AudioQueue 的衔接
 *   4. 暂停/恢复/销毁时正确清理管线资源
 *
 * 禁止:
 *   - 不得创建 ASR 服务或管理录音
 *   - 不得检查配额（由 StorySessionManager 在创建前完成）
 *   - 不得解析音色配置（由 StorySessionManager 完成）
 *   - 不得管理 wx.BackgroundAudioManager 生命周期（由 AudioQueueManager 管理）
 *
 * 协作方:
 *   - StoryGenerator → 持有，驱动 LLM 段落生成
 *   - StoryPlayer → 持有，驱动 TTS 合成
 *   - AudioQueueManager → 持有引用，驱动顺序播放
 *   - StorySessionManager → 被它创建和销毁
 */
import { logger } from '../utils/logger.js'
import { Messages } from '../utils/messages'
import { StoryGenerator, StoryResult } from './story.generator'
import { AudioQueueManager, AudioQueueCallbacks } from './audioQueue.service'
import { StatusLogger, StoryStatus } from './story.status.js'
import { CacheManager } from './cache-manager'
import { MakeStoryCallbacks, MakeStoryStatus } from './story.types.js'
import { LLMConfig } from './llm.stream.js'
import { StoryPipelineTracker } from './story-pipeline-tracker'
import { StoryPlayer, defaultFactoryContext } from './story-player'
import { TtsSynthesizer } from './tts/synthesizer'
import { TtsQueue } from './tts/queue'
import { createTTSProvider } from './tts/factory'
import { getCachedApiKey, preloadApiKey } from './api-key'
import { DEFAULT_VOICE_ID } from './voice-role.config'
import { saveStoryToHistory, consumeStoryQuota } from './story-session-side-effects'

export interface SharedSessionData {
  shareId: string
  fromOpenid: string
  voiceUri: string | null
}

export interface SessionConfig {
  callbacks: MakeStoryCallbacks
  llmConfig: LLMConfig | null
  playbackSpeed: number
  openid: string
  token: string
  prompt?: string
  pipelineTracker?: StoryPipelineTracker
  storyId?: string
  voice?: string
  customVoiceUri?: string
  type?: 'shared' | 'maked'
  sharedData?: SharedSessionData
}

export class StorySession {
  readonly storyId: string
  readonly type: 'shared' | 'maked'
  readonly sharedData?: SharedSessionData
  private status: MakeStoryStatus = MakeStoryStatus.Idle
  private muted: boolean = false
  private destroyed: boolean = false
  private callbacks: MakeStoryCallbacks
  private storyGenerator: StoryGenerator
  private player: StoryPlayer
  private audioManager: AudioQueueManager
  private pendingParagraphs: string[] = []
  private playIndex: number = -1
  private firstAudioStarted: boolean = false
  private lastState: string = 'init'
  private openid: string
  private token: string
  private prompt: string
  private playbackSpeed: number = 1.0
  private pipelineTracker?: StoryPipelineTracker

  constructor(config: SessionConfig) {
    this.pipelineTracker = config.pipelineTracker
    this.storyId = config.storyId || 'story_' + Date.now()
    this.type = config.type || 'maked'
    this.sharedData = config.sharedData
    logger.info('StorySession', 'created', { storyId: this.storyId, type: this.type, hasSharedData: !!this.sharedData, hasLlmConfig: !!config.llmConfig, playbackSpeed: config.playbackSpeed })
    this.callbacks = config.callbacks
    this.openid = config.openid
    this.token = config.token
    this.prompt = config.prompt || ''
    this.playbackSpeed = config.playbackSpeed ?? 1.0

    this.storyGenerator = this.buildStoryGenerator(config)
    
    this.audioManager = new AudioQueueManager({
      onFirstAudioReady: () => {
        this.status = MakeStoryStatus.Playing
        this.pipelineTracker?.onFirstAudioReady()
        this.mutedCallback(() => this.callbacks.onFirstAudioReady?.())
      },
      onFirstAudioPlayed: (timestamp: number) => {
        this.pipelineTracker?.onFirstAudioPlayed(timestamp)
      },
      onPlayStart: (index, text) => {
        this.playIndex = index
        logger.info('StorySession', 'PlayStart_TriggerPreload', { index, nextIndex: index + 1, storyId: this.storyId })
        this.mutedCallback(() => this.callbacks.onPlayStart?.(text))
        this.preloadNextParagraph(index + 1)
      },
      onPlayComplete: (i) => this.mutedCallback(() => this.callbacks.onPlayComplete?.(i)),
      onTimeUpdate: (currentTime, duration) => {
        this.mutedCallback(() => this.callbacks.onTimeUpdate?.(currentTime, duration))
      },
      onAllComplete: () => {
        this.status = MakeStoryStatus.Complete
        const history = CacheManager.getHistoryFromStorage()
        const keepStoryIds = history.map((h: any) => h.storyId).filter(Boolean)
        CacheManager.cleanAllCache(keepStoryIds)
        this.mutedCallback(() => this.callbacks.onAllComplete?.())
      },
      onPlayWaiting: (_currentIndex: number, _total: number) => {
        this.pipelineTracker?.onTtsWaitStart()
      },
      onAudioReady: (_index: number) => {
        this.pipelineTracker?.onTtsWaitEnd()
      },
      onError: (error: any, index: number) => this.handleAudioQueueError(error, index)
    })
    this.audioManager.setStoryId(this.storyId)
    
    this.player = this.buildStoryPlayer(config)
  }

  private buildStoryGenerator(config: SessionConfig): StoryGenerator {
    const generator = new StoryGenerator({
      onParagraph: (para, i) => this.handleParagraph(para, i),
      onComplete: (result) => this.handleStoryComplete(result),
      onError: (err) => this.handleError(err)
    })
    if (config.llmConfig) {
      generator.setLLMConfig(config.llmConfig)
    }
    return generator
  }

  private buildStoryPlayer(config: SessionConfig): StoryPlayer {
    const initialVoice = config.voice || DEFAULT_VOICE_ID
    const initialProvider = createTTSProvider(
      { provider: config.customVoiceUri ? 'api' : 'cloud', voice: initialVoice, customVoiceUri: config.customVoiceUri },
      defaultFactoryContext()
    )
    const synthesizer = new TtsSynthesizer(initialProvider)
    const ttsQueue = new TtsQueue(synthesizer, {}, 3)
    return new StoryPlayer({
      synthesizer,
      audioQueue: this.audioManager,
      ttsQueue,
      initialVoice,
      initialCustomVoiceUri: config.customVoiceUri,
      getApiKey: async (p) => p === 'siliconflow' ? (getCachedApiKey('siliconflow') || await preloadApiKey('siliconflow')) : null,
      storyId: this.storyId,
      createProvider: createTTSProvider,
      onParagraphAudioReady: (index, url) => {
        if (this.destroyed) return
        this.pipelineTracker?.onTtsComplete(index)
        logger.info('StorySession', 'onParagraphAudioReady', { storyId: this.storyId, index, urlLength: url.length })
        this.mutedCallback(() => this.callbacks.onAudioReady?.(url, index))
      },
      onParagraphAudioError: (index, error) => {
        if (this.destroyed) return
        if (error && error !== 'cancelled' && error !== 'replaced' && error !== 'skipped_duplicate') {
          logger.warn('StorySession', 'TTS error after retries', { storyId: this.storyId, index, error })
          this.handleError('语音合成出错，请稍后重试')
        }
      }
    })
  }

  private buildAudioCallbacks(): AudioQueueCallbacks {
    return {
      onFirstAudioReady: () => this.handleFirstAudioReady(),
      onFirstAudioPlayed: (ts: number) => this.pipelineTracker?.onFirstAudioPlayed(ts),
      onPlayStart: (index, text) => this.handlePlayStart(index, text),
      onPlayComplete: (i) => { logger.info('StorySession', 'onPlayComplete', { storyId: this.storyId, index: i }); this.mutedCallback(() => this.callbacks.onPlayComplete?.(i)) },
      onTimeUpdate: (ct, dur) => this.mutedCallback(() => this.callbacks.onTimeUpdate?.(ct, dur)),
      onAllComplete: () => this.handleAllComplete(),
      onPlayWaiting: () => this.pipelineTracker?.onTtsWaitStart(),
      onAudioReady: () => this.pipelineTracker?.onTtsWaitEnd(),
      onError: (error, index) => this.handleAudioQueueError(error, index)
    }
  }

  private handleFirstAudioReady(): void {
    const prevStatus = this.status
    this.status = MakeStoryStatus.Playing
    logger.info('StorySession', 'handleFirstAudioReady', { storyId: this.storyId, muted: this.muted, playIndex: this.playIndex, prevStatus, newStatus: this.status })
    this.pipelineTracker?.onFirstAudioReady()
    this.mutedCallback(() => this.callbacks.onFirstAudioReady?.())
  }

  private handlePlayStart(index: number, text: string): void {
    this.playIndex = index
    logger.info('StorySession', 'handlePlayStart', { index, storyId: this.storyId, muted: this.muted })
    this.mutedCallback(() => this.callbacks.onPlayStart?.(text))
    this.preloadNextParagraph(index + 1)
  }

  private handleAllComplete(): void {
    const prevStatus = this.status
    this.status = MakeStoryStatus.Complete
    const history = CacheManager.getHistoryFromStorage()
    const keepStoryIds = history.map((h: any) => h.storyId).filter(Boolean)
    CacheManager.cleanAllCache(keepStoryIds)
    logger.info('StorySession', 'handleAllComplete', { storyId: this.storyId, prevStatus, newStatus: this.status })
    this.mutedCallback(() => this.callbacks.onAllComplete?.())
  }

  getStatus(): MakeStoryStatus {
    return this.status
  }

  getAudioUrls(): string[] {
    return this.audioManager.getAllAudioUrls()
  }

  private mutedCallback(fn: () => void): void {
    if (!this.muted) {
      fn()
    }
  }

  pause(forceStop: boolean = false): void {
    const prevStatus = this.status
    logger.info('StorySession', 'pause', { storyId: this.storyId, status: prevStatus, muted: this.muted, forceStop })
    this.muted = true
    this.status = MakeStoryStatus.Paused
    this.audioManager.pause()
  }

  resume(): void {
    const prevStatus = this.status
    logger.info('StorySession', 'resume', { storyId: this.storyId, status: prevStatus, muted: this.muted })
    this.muted = false
    this.status = MakeStoryStatus.Playing
    this.audioManager.resume()
    logger.debug('StorySession', 'resume_StateChanged', { storyId: this.storyId, prevStatus, newStatus: this.status })
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    const prevStatus = this.status
    logger.info('StorySession', 'destroy', { storyId: this.storyId, status: prevStatus, playIndex: this.playIndex, muted: this.muted, destroyed: this.destroyed })
    this.muted = true
    this.pipelineTracker?.onAbandoned('replaced')
    this.pipelineTracker = undefined
    this.storyGenerator.abort()
    this.player.destroy()
    try {
      this.audioManager.destroy()
    } catch (e) {
      logger.error('StorySession', 'audioManager.destroy failed', e, { storyId: this.storyId })
    }
    this.pendingParagraphs = []
    CacheManager.cleanAllCache([this.storyId])
  }

  startGeneration(text: string): void {
    const prevStatus = this.status
    this.status = MakeStoryStatus.Generating
    const prev = this.lastState
    this.lastState = StoryStatus.Start as string
    StatusLogger.story(prev, StoryStatus.Start, 'startGeneration()')
    logger.info('StorySession', 'startGeneration', { storyId: this.storyId, textLength: text.length, prevStatus, newStatus: this.status })
    this.storyGenerator.generate(text, this.storyId)
  }

  playStory(audioUrls: string[], paragraphs?: string[]): void {
    this.audioManager.loadStory(audioUrls, paragraphs)
    this.audioManager.start()
    this.status = MakeStoryStatus.Playing
  }

  updateSpeed(speed: number): void {
    this.playbackSpeed = speed
    this.audioManager.setPlaybackSpeed(speed)
    logger.debug('StorySession', 'UpdateSpeed', { speed, storyId: this.storyId })
  }

  updateBgmRatio(ratio: number): void {
    this.audioManager.setBgmVolume(ratio / 100)
  }

  /**
   * 运行时切角色 (session-manager.applyVoiceConfig 调用)
   * 透调 player.applyVoiceConfig, 由 player 完成"暂停 + 换 provider + 重派发"
   */
  applyVoiceConfig(voice: string, customVoiceUri?: string): void {
    this.player.applyVoiceConfig(voice, customVoiceUri)
  }

  private isIgnorableError(error: any): boolean {
    const msg = error?.errMsg || error?.message
    return msg === 'cancelled' || msg === 'replaced' || msg === 'skipped_duplicate'
  }

  private delayForAttempt(attempt: number): number {
    return 3000 * (attempt + 1)
  }

  private async preloadOneWithRetry(paragraph: string, index: number, maxRetries: number = 2): Promise<string> {
    let lastError: Error | null = null
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const url = await this.player.preloadOne(paragraph, index)
        logger.info('StorySession', 'TTS preload success', { storyId: this.storyId, index, attempt: attempt + 1 })
        return url
      } catch (error) {
        lastError = error as Error
        if (this.isIgnorableError(error)) {
          throw error
        }
        if (attempt < maxRetries - 1) {
          const delay = this.delayForAttempt(attempt)
          logger.warn('StorySession', 'TTS failed, retrying', { storyId: this.storyId, index, attempt: attempt + 1, delay, error: (error as Error).message, textLength: paragraph.length, openid: this.openid ? this.openid.substring(0, 8) + '...' : 'missing' })
          await new Promise(resolve => setTimeout(resolve, delay))
        }
      }
    }
    throw lastError
  }

  private shouldPreload(index: number): boolean {
    const diff = index - this.playIndex
    if (diff > 3) {
      logger.info('StorySession', 'PreloadNextParagraph_SkippedAhead', { index, playIndex: this.playIndex, diff, storyId: this.storyId })
      return false
    }
    return true
  }

  private preloadNextParagraph(index: number): void {
    const text = this.audioManager.getItemText(index)
    if (!text) {
      logger.info('StorySession', 'PreloadNextParagraph_NoText', { index, storyId: this.storyId })
      return
    }
    if (!this.shouldPreload(index)) return
    logger.info('StorySession', 'PreloadNextParagraph', { index, textLength: text.length, storyId: this.storyId })
    this.pipelineTracker?.onTtsStart(index)
    this.dispatchPreload(index, text)
  }

  private dispatchPreload(index: number, paragraph: string, errorMessage?: string): void {
    logger.info('StorySession', 'dispatchPreload', { index, textLength: paragraph.length, storyId: this.storyId })
    this.preloadOneWithRetry(paragraph, index)
      .then((url) => {
        if (this.destroyed) return
        logger.info('StorySession', 'Preload_Complete', { index, storyId: this.storyId, urlLength: url.length })
      })
      .catch((e) => {
        if (this.isIgnorableError(e)) return
        logger.warn('StorySession', 'TTS preload failed after retries', { storyId: this.storyId, index, error: e.message, openid: this.openid ? this.openid.substring(0, 8) + '...' : 'missing' })
        if (errorMessage) {
          this.handleError(errorMessage)
        }
      })
  }

  private isIgnored(paragraph: string): boolean {
    return paragraph === '[IGNORE]' || paragraph.startsWith('[IGNORE]')
  }

  private handleParagraph(paragraph: string, index: number): void {
    if (this.destroyed) {
      logger.info('StorySession', 'Paragraph_Ignored_Destroyed', { index, storyId: this.storyId })
      return
    }
    logger.info('StorySession', 'Paragraph_Received', { index, status: this.status, text: paragraph.substring(0, 20), storyId: this.storyId })
    if (this.isIgnored(paragraph)) {
      this.handleIgnoredParagraph(paragraph, index)
      return
    }

    this.pendingParagraphs[index] = paragraph
    this.audioManager.addItem(index, paragraph)
    this.pipelineTracker?.onLlmParagraphArrived(index)
    logger.info('StorySession', 'paragraph generated', { storyId: this.storyId, index, textLength: paragraph.length })

    const prev = this.lastState
    this.lastState = StoryStatus.Paragraph as string
    StatusLogger.story(prev, StoryStatus.Paragraph, 'onParagraph()', index)

    if (index === 0) {
      this.startFirstParagraphPreload(paragraph, index)
    } else {
      this.scheduleParagraphPreload(index)
    }
  }

  private handleIgnoredParagraph(paragraph: string, index: number): void {
    logger.warn('StorySession', 'ignored_input', new Error(`LLM returned IGNORE: ${paragraph}`), { storyId: this.storyId, index })
    this.pipelineTracker?.onError('ignored_input')
    this.pipelineTracker?.flush()
    this.storyGenerator.abort()
    this.status = MakeStoryStatus.Error
    this.mutedCallback(() => this.callbacks.onIgnoredInput?.(paragraph))
  }

  private startFirstParagraphPreload(paragraph: string, index: number): void {
    saveStoryToHistory(this.storyId, this.pendingParagraphs)
    consumeStoryQuota(this.storyId, this.prompt)
    this.firstAudioStarted = true
    this.pipelineTracker?.onTtsStart(index)
    this.dispatchPreload(index, paragraph, '语音合成出错，请稍后重试')
  }

  private scheduleParagraphPreload(index: number): void {
    if (this.status === MakeStoryStatus.Playing || this.status === MakeStoryStatus.Generating) {
      this.preloadNextParagraph(index)
    }
  }

  private handleStoryComplete(result: StoryResult): void {
    if (this.destroyed) {
      logger.info('StorySession', 'StoryComplete_Ignored_Destroyed', { storyId: this.storyId })
      return
    }
    const audioUrls = this.audioManager.getAllAudioUrls()
    const title = result.title || '精彩故事'
    const paragraphs = this.pendingParagraphs.filter(p => p)
    logger.info('StorySession', 'story complete', { storyId: this.storyId, title, paragraphCount: paragraphs.length, audioCount: audioUrls.length })
    const prev = this.lastState
    this.lastState = StoryStatus.Complete as string
    StatusLogger.story(prev, StoryStatus.Complete, 'onStoryComplete()')

    this.pipelineTracker?.onComplete(paragraphs.length, result.text?.length || 0)
    this.pipelineTracker?.flush()

    CacheManager.updateStoryInHistory(this.storyId, { audioUrls, status: 'completed' })
    this.mutedCallback(() => this.callbacks.onStoryComplete?.(title, audioUrls, this.storyId, paragraphs))
    this.pendingParagraphs = []
    this.audioManager.markGenerationComplete()
  }

  private handleError(error: string): void {
    if (this.status === MakeStoryStatus.Idle || this.destroyed || this.status === MakeStoryStatus.Error) {
      logger.info('StorySession', 'handleError_Skipped', { storyId: this.storyId, status: this.status, destroyed: this.destroyed, error: error.substring(0, 30) })
      return
    }
    const prevStatus = this.status
    logger.error('StorySession', 'error', new Error(error), {
      status: prevStatus,
      storyId: this.storyId,
      playIndex: this.playIndex
    })

    this.pipelineTracker?.onError(error)
    this.pipelineTracker?.flush()

    this.storyGenerator.abort()
    this.player.clearPending()
    this.audioManager.pause()
    this.status = MakeStoryStatus.Error
    logger.info('StorySession', 'handleError_StateChanged', { storyId: this.storyId, prevStatus, newStatus: this.status })
    this.mutedCallback(() => this.callbacks.onError?.(error))
    CacheManager.cleanAllCache([this.storyId])
  }

  private handleAudioQueueError(error: any, index: number): void {
    if (this.isIgnorableError(error)) {
      logger.info('StorySession', 'AudioQueueError_Ignorable', { storyId: this.storyId, index, error: error?.errMsg || error?.message || error })
      return
    }
    const message = error?.errMsg || error?.message || JSON.stringify(error) || 'Unknown error'
    logger.error('StorySession', 'AudioQueueError', new Error(message), { storyId: this.storyId, index })
    this.handleError('播放出错：' + message)
  }
}
