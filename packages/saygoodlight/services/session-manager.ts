/**
 * StorySessionManager = 顶层编排器，管理单个活跃故事会话完整生命周期
 *
 * 职责:
 *   1. 管理 ASR 预热、LLM 配置预热、TTS 预热
 *   2. 接收语音/文本输入，创建 StorySession 并驱动其生命周期
 *   3. 会话切换时销毁旧会话、创建新会话
 *   4. 播放状态从 activeSession 派生 (getIsPlaying/getPlayingStoryId),无冗余字段
 *   5. 配额校验与消耗 (通过 EntitlementService)
 *
 * 禁止:
 *   - 不得直接管理音频播放（委托 StorySession）
 *   - 不得直接执行流式 LLM（委托 StorySession → StoryGenerator）
 *   - 不得直接执行 TTS 合成（委托 StorySession → StoryPlayer）
 *   - 不得持久化故事历史（委托 CacheManager / 副作用）
 *   - 不得同时持有多个活跃会话
 *
 * 协作方:
 *   - AsrService → 管理录音与语音识别
 *   - StorySession → 创建并管理单故事容器
 *   - MakeStoryController → 被它调用，透传 Page 层指令
 *   - EntitlementService → 调用它做配额校验/消耗
 *   - StoryPipelineTracker → 注入管线追踪器（被动观察）
 */
import { logger } from '../utils/logger.js'
import { state } from '../runtime/state.js'
import { Messages } from '../utils/messages'
import { AsrService } from './asr.service'
import { StorySession, SessionConfig, SharedSessionData } from './story-session'
import { MakeStoryCallbacks, MakeStoryStatus } from './story.types.js'
import { CacheManager } from './cache-manager'
import { preloadApiKey, getCachedApiKey } from './api-key'
import { LLMConfig } from './llm.stream.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'
import { StoryPipelineTracker } from './story-pipeline-tracker'
import { getVoiceRoleById, DEFAULT_ROLE_ID, DEFAULT_VOICE_ID } from './voice-role.config'
import { getVoiceUriByRoleId } from './custom-voice.service'
import { createTTSProvider } from './tts/factory'
import { TtsSynthesizer } from './tts/synthesizer'
import { defaultFactoryContext } from './story-player'

const WARMUP_TEXT = '。'

export class StorySessionManager {
  private asrService: AsrService
  private activeSession: StorySession | null = null
  private callbacks: MakeStoryCallbacks
  private isPreloaded: boolean = false
  private llmConfig: LLMConfig | null = null
  private openid: string = ''
  private token: string = ''
  private pipelineTracker: StoryPipelineTracker | null = null
  private currentStoryId: string | null = null
  private quotaExplicitlyDenied: boolean = false
  private warmupTtsPromise: Promise<void> | null = null

  constructor(callbacks: MakeStoryCallbacks) {
    this.callbacks = callbacks
    CacheManager.initCacheDirs()
    this.asrService = new AsrService({
      onTextUpdate: (text) => this.callbacks.onTextUpdate?.(text),
      onChunkComplete: (text, isFinal) => this.handleAsrResult(text, isFinal),
      onError: (err) => this.handleAsrError(err),
      onTimeout: () => {
        logger.warn('SessionManager', 'RecordingTimeout', new Error(`语音识别超时 ${this.asrService['config']?.maxDuration}ms`), { status: this.getStatus() })
        this.callbacks.onError?.(Messages.recording.timeout)
      }
    })
  }

  async preload(openid: string, token: string): Promise<void> {
    if (this.isPreloaded) return
    this.isPreloaded = true
    this.openid = openid
    this.token = token
    const preloadStart = Date.now()
    logger.info('SessionManager', 'PreloadStart', { timestamp: preloadStart })

    this.warmupTts()

    await Promise.all([
      this.asrService.preload(openid, token).catch((e) => {
        logger.error('SessionManager', 'ASR preload failed', e)
      }),
      this.preloadLlmConfig().catch((e) => {
        logger.error('SessionManager', 'LLM config preload failed', e)
      })
    ])

    if (this.llmConfig && this.llmConfig.provider !== 'tencent') {
      await preloadApiKey(this.llmConfig.provider).catch((e) => {
        logger.error('SessionManager', 'ApiKey preload failed', { error: e?.message })
      })
    }

    logger.info('SessionManager', 'PreloadDone', { duration: Date.now() - preloadStart })
  }

  private async preloadLlmConfig(): Promise<void> {
    try {
      const res = await callWithRecovery('getConfig', {
        keys: ['llm_base_url', 'llm_model', 'llm_provider', 'system_prompt', 'max_story_length', 'paragraph_length']
      })
      const result = res.result || {}
      if (result.code === 0 && result.config) {
      const cfg = result.config
      this.llmConfig = {
        baseUrl: cfg.llm_base_url,
        model: cfg.llm_model,
        provider: cfg.llm_provider,
        maxTokens: cfg.max_story_length,
        systemPrompt: cfg.system_prompt || '',
        paragraphLength: cfg.paragraph_length
      }
      } else {
        logger.error('SessionManager', 'LLM config preload failed', new Error('bad config'), { code: result.code })
      }
    } catch (e) {
      logger.error('SessionManager', 'LLM config preload failed', e)
    }
  }

  getStatus(): MakeStoryStatus {
    return this.activeSession?.getStatus() ?? MakeStoryStatus.Idle
  }

  getAudioUrls(): string[] {
    return this.activeSession?.getAudioUrls() || []
  }

  getIsPlaying(): boolean {
    return this.activeSession?.getStatus() === MakeStoryStatus.Playing
  }

  getPlayingStoryId(): string | null {
    return this.activeSession?.storyId ?? null
  }

  getActiveSession(): StorySession | null {
    return this.activeSession
  }

  updateCallbacks(callbacks: MakeStoryCallbacks): void {
    this.callbacks = callbacks
  }

  updateSpeed(speed: number): void {
    this.activeSession?.updateSpeed(speed)
  }

  updateBgmRatio(ratio: number): void {
    this.activeSession?.updateBgmRatio(ratio)
  }

  async startRecording(openid?: string, token?: string): Promise<void> {
    const status = this.getStatus()
    if (status === MakeStoryStatus.Recording) {
      logger.info('SessionManager', 'StartRecording_Skipped', { status })
      return
    }

    logger.info('SessionManager', 'StartRecording', { status, hasEntitlement: !!state.entitlement, isPreloaded: this.isPreloaded })

    if (!this.isPreloaded) {
      const oid = openid || this.openid
      const tok = token || this.token
      if (oid && tok) {
        logger.info('SessionManager', 'LazyPreloadTriggered', {})
        this.preload(oid, tok).catch((e) => {
          logger.error('SessionManager', 'LazyPreloadFailed', e)
        })
      } else {
        logger.error('SessionManager', 'LazyPreloadSkipped_NoCredentials', new Error('Missing openid/token for lazy preload'))
      }
    }

    this.quotaExplicitlyDenied = false
    const entitlement = state.entitlement
    if (entitlement) {
      const check = entitlement.canRecord()
      logger.info('SessionManager', 'CanRecordCheck', { allowed: check.allowed, reason: check.reason })
      if (!check.allowed) {
        logger.warn('SessionManager', 'StartRecording_TokenExpired', new Error('token expired'), { reason: check.reason })
        this.callbacks.onError?.(Messages.entitlement.tokenExpired)
        return
      }
      logger.info('SessionManager', 'StartRecording_LaunchQuotaCheck', {})
      this.runQuotaCheck(entitlement).then(result => {
        logger.info('SessionManager', 'QuotaCheckResult', { allowed: result.allowed, reason: result.reason })
        if (!result.allowed && result.reason !== 'timeout' && result.reason !== 'checkFailed') {
          logger.info('SessionManager', 'QuotaExplicitlyDenied', { reason: result.reason })
          this.quotaExplicitlyDenied = true
        }
      }).catch(() => {})
    } else {
      logger.info('SessionManager', 'StartRecording_NoEntitlement', {})
    }

    // 有旧 session 时：先强制停止音频，再触发 UI 清零，再销毁 session
    // 不仅 pause，必须 destroy：避免 ASR 失败后 session 孤立在内存
    if (this.activeSession) {
      const pauseStatus = this.activeSession.getStatus()
      const oldStoryId = this.activeSession.storyId
      logger.info('SessionManager', 'StartRecording_InterruptSession', {
        status: pauseStatus,
        storyId: oldStoryId
      })
      this.activeSession.pause(true)   // 先强制停止底层音频，防止 destroy 过程中有残余音频播放
      this.callbacks.onStoryInterrupted?.()  // 立即清零 UI（文字、进度、isPlaying）
      try {
        this.activeSession.destroy()
      } catch (e) {
        logger.error('SessionManager', 'StartRecording_DestroyFailed', e, { storyId: oldStoryId })
      }
      this.activeSession = null
      logger.info('SessionManager', 'StartRecording_OldSessionDestroyed', { storyId: oldStoryId })
    } else {
      logger.info('SessionManager', 'StartRecording_NoActiveSession', { status })
    }

    const storyId = 'story_' + Date.now()
    this.currentStoryId = storyId

    this.pipelineTracker = new StoryPipelineTracker(storyId)
    this.pipelineTracker.onRecordStart()
    this.asrService.startRecording()
    this.warmupTts()
  }

  private async runQuotaCheck(entitlement: any): Promise<{ allowed: boolean; reason?: string }> {
    const quotaCheck = entitlement.checkQuota(this.openid, this.token)
    const timeout = new Promise<{ allowed: boolean; reason?: string }>((resolve) => {
      setTimeout(() => resolve({ allowed: false, reason: 'timeout' }), 8000)
    })
    return Promise.race([quotaCheck, timeout])
  }

  private warmupTts(): Promise<void> {
    if (this.warmupTtsPromise) return this.warmupTtsPromise
    this.warmupTtsPromise = this.doWarmupTts()
      .finally(() => { this.warmupTtsPromise = null })
    return this.warmupTtsPromise
  }

  private async doWarmupTts(): Promise<void> {
    const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
    if (selectedRoleId.startsWith('custom_')) {
      await this.warmupSiliconflowTts(selectedRoleId)
      return
    }
    await this.warmupEdgeTts()
  }

  private async warmupEdgeTts(): Promise<void> {
    await callWithRecovery('edge-tts-proxy', { text: '', openid: this.openid, token: this.token })
      .catch(() => logger.info('SessionManager', 'EdgeTTS warmup ignored'))
  }

  private async warmupSiliconflowTts(roleId: string): Promise<void> {
    await preloadApiKey('siliconflow').catch((e) => {
      logger.error('SessionManager', 'SiliconFlow ApiKey preload failed', { error: e?.message })
    })
    if (!getCachedApiKey('siliconflow')) {
      logger.warn('SessionManager', 'SiliconFlow warmup skipped: no api key')
      return
    }
    const voiceUri = await getVoiceUriByRoleId(roleId)
    if (!voiceUri) {
      logger.warn('SessionManager', 'SiliconFlow warmup skipped: no voice uri', { roleId })
      return
    }
    const provider = createTTSProvider(
      { provider: 'api', voice: voiceUri, customVoiceUri: voiceUri },
      defaultFactoryContext()
    )
    await new TtsSynthesizer(provider).synthesize(WARMUP_TEXT, voiceUri, 1.0)
      .then(() => logger.info('SessionManager', 'SiliconFlow warmup success', { roleId }))
      .catch((e) => logger.info('SessionManager', 'SiliconFlow warmup ignored', { error: e?.message, roleId }))
  }

  async stopRecording(): Promise<void> {
    logger.info('SessionManager', 'StopRecording', { status: this.getStatus(), storyId: this.currentStoryId })
    this.pipelineTracker?.onRecordEnd()
    this.asrService.stopRecording('MANUAL')
  }

  async cancelRecording(): Promise<void> {
    logger.info('SessionManager', 'CancelRecording', { status: this.getStatus() })
    if (this.pipelineTracker) {
      this.pipelineTracker.onAbandoned('user_cancelled')
      this.pipelineTracker = null
      this.currentStoryId = null
    }
    this.asrService.cancelRecording()
  }

  private async handleAsrResult(text: string, isFinal: boolean): Promise<void> {
    if (!isFinal) return

    const textLen = text ? text.trim().length : 0
    logger.info('SessionManager', 'HandleAsrResult', { textLength: textLen, isFinal, textPreview: text?.substring(0, 30), hasActiveSession: !!this.activeSession, quotaExplicitlyDenied: this.quotaExplicitlyDenied, storyId: this.currentStoryId })

    this.callbacks.onAsrFinalResult?.(text)

    if (this.quotaExplicitlyDenied) {
      logger.warn('SessionManager', 'HandleAsrResult_BlockedByQuota', new Error('额度已用完'), { textLen })
      this.pipelineTracker = null
      this.currentStoryId = null
      this.callbacks.onError?.(Messages.entitlement.quotaExhausted)
      return
    }

    if (textLen >= 7) {
      logger.info('SessionManager', 'HandleAsrResult_Branch_ValidInput', { textLen, storyId: this.currentStoryId })
      // 【竞态防御】ASR识别成功，立即销毁旧管线，不留任何恢复可能
      if (this.activeSession) {
        const oldStoryId = this.activeSession['storyId']
        const oldStatus = this.activeSession.getStatus()
        logger.info('SessionManager', 'HandleAsrResult_DestroyOldSession', { oldStoryId, oldStatus, textPreview: text?.substring(0, 20) })
        this.callbacks.onStoryInterrupted?.()
        try {
          this.activeSession.pause(true)
          this.activeSession.destroy()
        } catch (e) {
          logger.error('SessionManager', 'HandleAsrResult destroy old session failed', e)
        }
        this.activeSession = null
        logger.info('SessionManager', 'HandleAsrResult_OldSessionDestroyed', { oldStoryId })
      } else {
        logger.info('SessionManager', 'HandleAsrResult_NoOldSession', { textPreview: text?.substring(0, 20) })
      }
      await this.startSessionFromPrompt(text, 'asr')
    } else {
      logger.info('SessionManager', 'HandleAsrResult_Branch_InvalidInput', { textLen, isZeroLen: textLen === 0, hasActiveSession: !!this.activeSession, storyId: this.currentStoryId })
      this.pipelineTracker = null
      this.currentStoryId = null
      this.onInvalidInput(text)
    }
  }

  private async onValidInputInternal(text: string, customVoiceUriOverride?: string, type?: 'shared' | 'maked', sharedData?: SharedSessionData): Promise<void> {
    logger.info('SessionManager', 'onValidInputInternal', { textLength: text.length, hasCustomVoiceUriOverride: !!customVoiceUriOverride, type, hasSharedData: !!sharedData, storyId: this.currentStoryId })

    // 第一行同步代码：立即销毁旧会话，堵住异步等待期间的诈尸时间窗
    if (this.activeSession) {
      const oldStoryId = this.activeSession['storyId']
      const oldStatus = this.activeSession.getStatus()
      logger.info('SessionManager', 'onValidInputInternal_DestroyOld', { oldStoryId, oldStatus, textLength: text.length })
      this.callbacks.onStoryInterrupted?.()
      try {
        this.activeSession.pause(true)  // 先强制停止，清空底层音频缓冲
        this.activeSession.destroy()     // 再销毁会话
      } catch (e) {
        logger.error('SessionManager', 'onValidInputInternal destroy failed', e, { textLength: text.length })
      }
      this.activeSession = null  // 立即置空，防止后续异步代码访问旧会话
      logger.info('SessionManager', 'onValidInputInternal_OldDestroyed', { oldStoryId })
    }

    const wrappedCallbacks: MakeStoryCallbacks = {
      ...this.callbacks,
      onFirstAudioReady: () => {
        this.callbacks.onFirstAudioReady?.()
      },
      onAllComplete: () => {
        this.callbacks.onAllComplete?.()
      },
      onStoryInterrupted: () => {
        this.callbacks.onStoryInterrupted?.()
      },
      onIgnoredInput: () => {
        logger.warn('SessionManager', 'ignored_input', new Error(`LLM returned IGNORE for input: ${text.substring(0, 20)}`), { textLength: text.length })
        this.activeSession?.destroy()
        this.activeSession = null
        this.pipelineTracker = null
        this.currentStoryId = null
        this.callbacks.onError?.(Messages.asr.notClear)
      }
    }

    let voiceConfig: any
    if (customVoiceUriOverride) {
      voiceConfig = { provider: 'api', ttsVoiceId: 'custom', customVoiceUri: customVoiceUriOverride }
      logger.info('SessionManager', 'ShareSessionStarting', { textLength: text.length, hasCustomVoiceUri: true })
    } else {
      const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
      const effectiveRoleId = selectedRoleId.startsWith('custom_')
        ? await this._resolveCustomVoiceRoleId(selectedRoleId)
        : selectedRoleId
      voiceConfig = await resolveVoiceConfig(effectiveRoleId)
    }
    logger.info('SessionManager', 'VoiceConfig_Resolved', {
      provider: voiceConfig.provider, ttsVoiceId: voiceConfig.ttsVoiceId,
      customVoiceUri: voiceConfig.customVoiceUri, fromShare: !!customVoiceUriOverride
    })

    const config: SessionConfig = {
      callbacks: wrappedCallbacks,
      llmConfig: this.llmConfig,
      playbackSpeed: (wx as any).getStorageSync('playbackSpeed') || 1.0,
      openid: this.openid,
      token: this.token,
      prompt: text,
      pipelineTracker: this.pipelineTracker || undefined,
      storyId: this.pipelineTracker?.getStoryId(),
      voice: voiceConfig.ttsVoiceId,
      customVoiceUri: voiceConfig.customVoiceUri,
      type,
      sharedData
    }

    this.activeSession = new StorySession(config)
    const newStoryId = config.storyId || 'unknown'
    logger.info('SessionManager', 'NewSessionCreated', { storyId: newStoryId, textLength: text.length, voice: voiceConfig.ttsVoiceId })
    this.activeSession.startGeneration(text)
  }

  private async startSessionFromPrompt(text: string, source: 'asr' | 'text', customVoiceUriOverride?: string, type?: 'shared' | 'maked', sharedData?: SharedSessionData): Promise<void> {
    logger.info('SessionManager', 'StartSessionFromPrompt', { source, textLength: text.length, hasCustomVoiceUriOverride: !!customVoiceUriOverride, type, hasSharedData: !!sharedData, storyId: this.currentStoryId })
    this.markPipelineInput(source, text)
    this.saveLastPrompt(text, source)
    await this.onValidInputInternal(text, customVoiceUriOverride, type, sharedData)
  }

  private markPipelineInput(source: 'asr' | 'text', text: string): void {
    if (source === 'text') {
      const storyId = 'story_text_' + Date.now()
      this.currentStoryId = storyId
      this.pipelineTracker = new StoryPipelineTracker(storyId)
      this.pipelineTracker.onTextInput(text)
    } else {
      const storyId = 'story_' + Date.now()
      this.currentStoryId = storyId
      this.pipelineTracker = new StoryPipelineTracker(storyId)
      this.pipelineTracker.onAsrResult(text)
    }
    this.pipelineTracker.onLlmStart()
  }

  async makeStory(prompt: string, openid?: string, token?: string, options?: { customVoiceUri?: string, type?: 'shared' | 'maked', sharedData?: SharedSessionData }): Promise<void> {
    const text = (prompt || '').trim()
    const textLen = text.length
    logger.info('SessionManager', 'MakeStory', { textLen, source: 'text', hasCustomVoiceUri: !!options?.customVoiceUri, storyId: this.currentStoryId })

    if (textLen < 7) {
      logger.warn('SessionManager', 'MakeStory_TooShort', textLen)
      this.callbacks.onError?.(Messages.asr.tooShort)
      if (this.activeSession && this.activeSession.getStatus() === MakeStoryStatus.Paused) {
        this.activeSession.resume()
      }
      return
    }

    // 这是一个单独的调用分支，不理会当前的录音状态
    // const status = this.getStatus()
    // if (status === MakeStoryStatus.Recording) {
    //   logger.warn('SessionManager', 'MakeStory_BlockedByRecording', new Error('recording in progress'), { textLen })
    //   this.callbacks.onError?.(Messages.recording.busy)
    //   return
    // }

    if (openid) this.openid = openid
    if (token) this.token = token

    if (!this.isPreloaded && this.openid && this.token) {
      this.preload(this.openid, this.token).catch((e) => {
        logger.error('SessionManager', 'MakeStory_LazyPreloadFailed', e)
      })
    }

    this.startSessionFromPrompt(text, 'text', options?.customVoiceUri, options?.type, options?.sharedData)
  }

  getLastPrompt(): string | null {
    return (wx as any).getStorageSync('lastPrompt') || null
  }

  saveLastPrompt(text: string, source: 'asr' | 'text' = 'asr'): void {
    (wx as any).setStorageSync('lastPrompt', text)
    logger.info('SessionManager', 'SaveLastPrompt', { textLength: text.length, source, storyId: this.currentStoryId })
  }

  private onInvalidInput(text: string): void {
    const textLen = text ? text.trim().length : 0
    const hasActiveSession = !!this.activeSession
    const status = hasActiveSession ? this.activeSession.getStatus() : 'none'
    const wasPaused = hasActiveSession && status === MakeStoryStatus.Paused

    if (textLen === 0) {
      this.callbacks.onError?.(Messages.asr.notClear)
      logger.warn('SessionManager', 'InvalidInput_Empty', new Error('Empty speech'), { 
        textLen, 
        hasActiveSession, 
        status 
      })
    } else {
      this.callbacks.onError?.(Messages.asr.tooShort)
      logger.warn('SessionManager', 'InvalidInput_TooShort', new Error('Speech too short'), { 
        textLen, 
        hasActiveSession, 
        status 
      })
    }

    if (hasActiveSession) {
      // 录音打断后即使输入无效也不恢复旧播放，避免竞态恢复
      logger.info('SessionManager', 'InvalidInput_KeepPaused', { status, wasPaused })
    }
  }

  private handleAsrError(err: string): void {
    logger.error('SessionManager', 'ASR error', new Error(err), { hasActiveSession: !!this.activeSession, storyId: this.currentStoryId })
    if (err.includes('auth') || err.includes('deny') || err.includes('fail')) {
      this.asrService.stopRecording()
      this.callbacks.onError?.(Messages.recording.authRetry)
    } else {
      this.activeSession?.['handleError']?.(err)
      this.callbacks.onError?.(err)
    }
  }

  async playStory(story: { audioUrls: string[]; paragraphs?: string[]; storyId?: string }): Promise<void> {
    if (!story.audioUrls || story.audioUrls.length === 0) {
      return
    }

    // 先强制停止再销毁旧会话
    try {
      if (this.activeSession) {
        this.activeSession.pause(true)  // 强制停止，清空底层音频缓冲
        this.activeSession.destroy()
      }
    } catch (e) {
      logger.error('SessionManager', 'playStory destroy failed', e, { storyId: story.storyId })
    }
    this.activeSession = null  // 立即置空
    logger.info('SessionManager', 'playStory', { storyId: story.storyId, audioUrlsCount: story.audioUrls.length })

    const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
    const voiceConfig = await resolveVoiceConfig(selectedRoleId)

    const config: SessionConfig = {
      callbacks: this.callbacks,
      llmConfig: this.llmConfig,
      playbackSpeed: (wx as any).getStorageSync('playbackSpeed') || 1.0,
      openid: this.openid,
      token: this.token,
      voice: voiceConfig.ttsVoiceId,
      customVoiceUri: voiceConfig.customVoiceUri
    }

    this.activeSession = new StorySession(config)
    this.activeSession.playStory(story.audioUrls, story.paragraphs)
  }

  pause(): void {
    const status = this.getStatus()
    if (status !== MakeStoryStatus.Playing) {
      return
    }
    this.activeSession?.pause()
  }

  resume(): void {
    const status = this.getStatus()
    if (status !== MakeStoryStatus.Paused) {
      return
    }
    this.activeSession?.resume()
  }

  destroy(): void {
    if (this.pipelineTracker && !this.activeSession) {
      this.pipelineTracker.onAbandoned('destroyed')
    }
    // 先强制停止再销毁
    if (this.activeSession) {
      this.activeSession.pause(true)  // 强制停止，清空底层音频缓冲
      this.activeSession.destroy()
    }
    this.activeSession = null
    this.pipelineTracker = null
    this.currentStoryId = null
    this.asrService.destroy()
  }

  /**
   * 运行时切换角色 (用户从 settings 页面切)
   *
   * 链路:
   *   1. 解析新 roleId 拿 {voice, customVoiceUri, provider}
   *   2. 调 activeSession.player.applyVoiceConfig(voice, customVoiceUri)
   *   3. player 内部: 暂停 + 原子切 provider + 清 i 之后 + 重新派发
   *   4. 写 wx.setStorageSync('selectedRoleId', roleId) 持久化
   *
   * 无 active session 时: 仅写 storage, 静默 return
   */
  async applyVoiceConfig(roleId: string): Promise<void> {
    try {
      ;(wx as any).setStorageSync('selectedRoleId', roleId)
    } catch (e) {
      logger.error('SessionManager', 'applyVoiceConfig setStorage failed', e, { roleId })
    }
    if (!this.activeSession) {
      logger.info('SessionManager', 'ApplyVoiceConfig_NoActiveSession', { roleId })
      return
    }
    const voiceConfig = await resolveVoiceConfig(roleId)
    try {
      this.activeSession.applyVoiceConfig(voiceConfig.ttsVoiceId, voiceConfig.customVoiceUri)
      logger.info('SessionManager', 'ApplyVoiceConfig', { roleId, voice: voiceConfig.ttsVoiceId, customVoiceUri: voiceConfig.customVoiceUri })
    } catch (e) {
      logger.error('SessionManager', 'applyVoiceConfig player failed', e, { roleId })
    }
  }

  /**
   * 解析自定义角色的实际生效 ID
   * 自定义音色不再消耗额度，只查 URI 是否存在
   * 仅对 custom_ 前缀角色调用
   */
  private async _resolveCustomVoiceRoleId(selectedRoleId: string): Promise<string> {
    const voiceUri = await getVoiceUriByRoleId(selectedRoleId)
    if (voiceUri) {
      logger.info('SessionManager', 'CustomVoiceRole_Resolved', { selectedRoleId, voiceUri })
      return selectedRoleId
    }
    logger.warn('SessionManager', 'CustomVoiceRoleNotFound_FallbackDefault', { selectedRoleId })
    return DEFAULT_ROLE_ID
  }
}

export async function resolveVoiceConfig(roleId: string): Promise<{
  ttsVoiceId: string
  customVoiceUri?: string
  provider: 'cloud' | 'siliconflow'
}> {
  if (roleId.startsWith('custom_')) {
    const uri = await getVoiceUriByRoleId(roleId)
    if (uri) {
      logger.info('SessionManager', 'VoiceConfig_Custom', { roleId, voiceUri: uri })
      return { ttsVoiceId: 'siliconflow-custom', customVoiceUri: uri, provider: 'siliconflow' }
    }
    logger.warn('SessionManager', 'VoiceConfig_CustomNotFound_Fallback', { roleId })
  }
  const role = getVoiceRoleById(roleId)
  return {
    ttsVoiceId: role?.voice || DEFAULT_VOICE_ID,
    provider: 'cloud'
  }
}
