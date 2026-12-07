/**
 * StoryPlayer = 切角色+重派发编排层，持有 TtsSynthesizer+TtsQueue+AudioQueueLike
 *
 * 职责:
 *   1. 持有 TtsSynthesizer + TtsQueue，驱动段落级 TTS 合成
 *   2. 支持热替换音色 (applyVoiceConfig)：原子切换 provider，清除待合成队列，用新音色重派发
 *   3. 管理段落文本存储 (paragraphs)，支持重派发
 *   4. 合成完成后通知 AudioQueue 播放
 *
 * 禁止:
 *   - 不得拥有或管理 wx.BackgroundAudioManager
 *   - 不得执行 LLM 调用
 *   - 不得管理 session 生命周期或配额
 *   - 不得直接操作 ASR 录音
 *
 * 协作方:
 *   - TtsSynthesizer → 持有，执行单次 TTS 合成
 *   - TtsQueue → 持有，并发控制段落级合成
 *   - AudioQueueLike → 鸭子类型引用，驱动播放层
 *   - StorySession → 被它创建和管理
 */
import { logger } from '../utils/logger.js'
import { CacheManager } from './cache-manager'
import { TtsSynthesizer } from './tts/synthesizer'
import { TtsQueue } from './tts/queue'
import { createTTSProvider, FactoryContext } from './tts/factory'
import type { ITTSProvider } from './tts/interface'
import { getCachedApiKey, preloadApiKey } from './api-key'

/**
 * AudioQueueLike = 播放层抽象, StoryPlayer 只需要 pause/play/getCurrentIndex/setAudioReady
 *
 * 故意做成 duck-type 接口, 避免 StoryPlayer 强依赖 GlobalAudioPlayer 类
 * (测试时可以传 mock; 真接入时传 GlobalAudioPlayer.getInstance())
 */
export interface AudioQueueLike {
  getCurrentIndex(): number
  pause(): void
  play(): void
  reEnable(): void
  setAudioReady(index: number, audioUrl: string): void
}

/**
 * StoryPlayer = "切角色 + 重派发" 编排层
 *
 * 职责:
 *   1. 持有 TtsSynthesizer (含可热替换的 provider)
 *   2. 持有 TtsQueue (管段落合成)
 *   3. 持有 AudioQueueLike (管播放)
 *   4. 持有 paragraphs[] (切角色时知道要重派发哪些 text)
 *   5. 暴露 applyVoiceConfig(v, uri) —— 一次完成: 原子换 provider + 暂停 + 清队列 + 重派发
 *
 * 关键设计:
 *   - applyVoiceConfig 是"切角色"的唯一入口, 所有副作用一次闭环
 *   - 段落 i 之前 (done 状态) 的 audio 文件保留, 不浪费
 *   - 段落 i 之后 (pending/converting) 清掉, 用新 voice 重派发
 */
export interface StoryPlayerDeps {
  synthesizer: TtsSynthesizer
  audioQueue: AudioQueueLike
  ttsQueue: TtsQueue
  initialVoice: string
  initialCustomVoiceUri?: string
  getApiKey: (provider: 'cloud' | 'siliconflow') => Promise<string | null>
  storyId: string
  createProvider?: (config: { provider: 'cloud' | 'api'; voice: string; customVoiceUri?: string }, ctx: FactoryContext) => ITTSProvider
  onParagraphAudioReady?: (index: number, audioUrl: string) => void
  onParagraphAudioError?: (index: number, error: string) => void
}

export class StoryPlayer {
  private synthesizer: TtsSynthesizer
  private audioQueue: AudioQueueLike
  private ttsQueue: TtsQueue
  private getApiKey: (provider: 'cloud' | 'siliconflow') => Promise<string | null>
  private createProvider: StoryPlayerDeps['createProvider']
  private onParagraphAudioReady?: (index: number, audioUrl: string) => void
  private onParagraphAudioError?: (index: number, error: string) => void
  private paragraphs: string[] = []
  private currentVoice: string
  private currentCustomVoiceUri?: string
  private storyId: string
  private destroyed: boolean = false
  private inflightResolvers: Map<number, { resolve: (url: string) => void; reject: (err: Error) => void }> = new Map()

  constructor(deps: StoryPlayerDeps) {
    this.synthesizer = deps.synthesizer
    this.audioQueue = deps.audioQueue
    this.ttsQueue = deps.ttsQueue
    this.getApiKey = deps.getApiKey
    this.createProvider = deps.createProvider
    this.onParagraphAudioReady = deps.onParagraphAudioReady
    this.onParagraphAudioError = deps.onParagraphAudioError
    this.currentVoice = deps.initialVoice
    this.currentCustomVoiceUri = deps.initialCustomVoiceUri
    this.storyId = deps.storyId

    logger.debug('StoryPlayer', 'created', { storyId: this.storyId, voice: this.currentVoice })

    // 把 ttsQueue 的合成结果接到 audioQueue + 外部回调
    this.ttsQueue.bindCallbacks({
      onAudioReady: (i, buf) => this.handleAudioReady(i, buf),
      onError: (i, err) => this.handleAudioError(i, err)
    })
  }

  private async handleAudioReady(index: number, buffer: ArrayBuffer): Promise<void> {
    if (this.destroyed) return
    try {
      const url = await CacheManager.saveAudioBuffer(buffer, this.storyId, index)
      if (this.destroyed) return
      this.audioQueue.setAudioReady(index, url)
      this.inflightResolvers.get(index)?.resolve(url)
      this.inflightResolvers.delete(index)
      this.onParagraphAudioReady?.(index, url)
    } catch (e: any) {
      logger.error('StoryPlayer', 'SaveAudioBufferFailed', e, { index, storyId: this.storyId })
      const msg = e?.message || 'save_failed'
      this.inflightResolvers.get(index)?.reject(new Error(msg))
      this.inflightResolvers.delete(index)
      this.onParagraphAudioError?.(index, msg)
    }
  }

  private handleAudioError(index: number, error: string): void {
    this.inflightResolvers.get(index)?.reject(new Error(error))
    this.inflightResolvers.delete(index)
    this.onParagraphAudioError?.(index, error)
  }

  /**
   * LLM 一段输完时调 (StorySession 调)
   * 返回 Promise, resolve 时给出 audioUrl
   */
  enqueueParagraph(index: number, text: string): Promise<string> {
    if (this.destroyed) return Promise.reject(new Error('destroyed'))
    this.paragraphs[index] = text
    const voice = this.currentCustomVoiceUri || this.currentVoice
    return new Promise<string>((resolve, reject) => {
      this.inflightResolvers.set(index, { resolve, reject })
      this.ttsQueue.enqueue(index, text, voice, this.storyId)
    })
  }

  /**
   * 兼容旧 API: await 一个段落的 url
   */
  preloadOne(text: string, index: number): Promise<string> {
    return this.enqueueParagraph(index, text)
  }

  /**
   * 切角色 (用户从 settings 页面切换时调)
   *
   * 流程:
   *   1. 暂停当前播放
   *   2. 用新 voice 算 provider (CustomSiliconFlowTTSProvider 或 PublicSiliconFlowTTSProvider)
   *   3. 原子切 provider (Synthesizer.setProvider)
   *   4. 记录当前播放段落 i
   *   5. 清掉 i 之后所有 pending 任务
   *   6. 用新 voice 重新派发 i 起的所有段落
   */
  private createNewVoiceQueue(voice: string, customVoiceUri?: string): { provider: ITTSProvider, queue: TtsQueue } | null {
    try {
      const factory = this.createProvider ?? createTTSProvider
      const provider = factory(
        { provider: this.inferProvider(customVoiceUri), voice, customVoiceUri },
        { getApiKey: this.getApiKey }
      )
      const queue = new TtsQueue(this.synthesizer, {}, 3)
      queue.bindCallbacks({
        onAudioReady: (i, buf) => this.handleAudioReady(i, buf),
        onError: (i, err) => this.handleAudioError(i, err)
      })
      return { provider, queue }
    } catch (e: any) {
      logger.error('StoryPlayer', 'ApplyVoiceConfig_CreateFailed', e, { storyId: this.storyId, voice })
      return null
    }
  }

  applyVoiceConfig(voice: string, customVoiceUri?: string): void {
    if (this.destroyed) {
      logger.info('StoryPlayer', 'ApplyVoiceConfig_Ignored_Destroyed', { voice, customVoiceUri })
      return
    }

    // 1. 先创建新 provider 和队列（失败不影响旧状态）
    const created = this.createNewVoiceQueue(voice, customVoiceUri)
    if (!created) return

    // 2. 原子切换：所有创建成功后才替换
    const oldVoice = this.currentVoice
    const oldUri = this.currentCustomVoiceUri
    const currentPlayIndex = this.audioQueue.getCurrentIndex()
    this.synthesizer.setProvider(created.provider)
    this.currentVoice = voice
    this.currentCustomVoiceUri = customVoiceUri

    logger.info('StoryPlayer', 'ApplyVoiceConfig_CreateNewQueue', {
      storyId: this.storyId, currentPlayIndex,
      oldQueueItems: this.ttsQueue.getStatus(),
      paragraphsToEnqueue: this.paragraphs.length - currentPlayIndex - 1
    })

    // 3. 从 i+1 开始向新队列派发 TTS 任务
    const voiceUri = customVoiceUri || voice
    for (let i = currentPlayIndex + 1; i < this.paragraphs.length; i++) {
      const text = this.paragraphs[i]
      if (text) created.queue.enqueue(i, text, voiceUri, this.storyId)
    }

    // 4. 异步销毁旧 TtsQueue (不阻塞)
    const oldTtsQueue = this.ttsQueue
    logger.info('StoryPlayer', 'ApplyVoiceConfig_DestroyOldQueue', {
      storyId: this.storyId, oldQueueStatus: oldTtsQueue.getStatus()
    })
    setTimeout(() => oldTtsQueue.destroy(), 100)

    // 5. 替换引用
    this.ttsQueue = created.queue

    logger.info('StoryPlayer', 'ApplyVoiceConfig', {
      storyId: this.storyId, oldVoice, oldUri, newVoice: voice, newUri: customVoiceUri,
      fromIndex: currentPlayIndex, totalParagraphs: this.paragraphs.length
    })
  }

  /**
   * 从 index 起重新派发所有段落
   * (applyVoiceConfig 内部调, 也可独立调)
   */
  regenerateFrom(index: number): void {
    if (this.destroyed) return
    const voice = this.currentCustomVoiceUri || this.currentVoice
    for (let i = index; i < this.paragraphs.length; i++) {
      const text = this.paragraphs[i]
      if (text) this.ttsQueue.enqueue(i, text, voice, this.storyId)
    }
  }

  pause(): void {
    this.audioQueue.pause()
  }

  resume(): void {
    this.audioQueue.play()
  }

  destroy(): void {
    logger.debug('StoryPlayer', 'destroy', { storyId: this.storyId })
    this.destroyed = true
    this.ttsQueue.destroy()
    // 不 reject inflightResolvers - 让 await 自然 pending 结束 (上层已 destroy, 没人 await)
    this.inflightResolvers.clear()
  }

  /**
   * 取消所有 pending 任务 (StorySession.handleError 用)
   * 业务错误路径, reject 让 await 抛出 'cancelled'
   */
  clearPending(): void {
    for (const [, r] of this.inflightResolvers) r.reject(new Error('cancelled'))
    this.inflightResolvers.clear()
    this.ttsQueue.clearFrom(0)
  }

  private inferProvider(customVoiceUri?: string): 'cloud' | 'api' {
    return customVoiceUri ? 'api' : 'cloud'
  }
}

/**
 * 默认 FactoryContext: 从 api-key.ts 拿真实 key
 * StorySession 用这个构造 StoryPlayer
 */
export function defaultFactoryContext(): FactoryContext {
  return {
    getApiKey: async (p) => {
      if (p === 'siliconflow') {
        let key = getCachedApiKey('siliconflow')
        if (!key) key = await preloadApiKey('siliconflow')
        return key
      }
      return null
    }
  }
}
