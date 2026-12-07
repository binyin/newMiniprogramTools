/**
 * StoryGenerator = 封装 LLMStreamService，prompt→段落文本流
 *
 * 职责:
 *   1. 接收 prompt，调用 LLMStreamService 生成故事文本
 *   2. 累积段落，段落到达时触发 onParagraph 回调
 *   3. 生成完成时触发 onComplete 回调，返回完整结果
 *
 * 禁止:
 *   - 不得执行 TTS 合成或音频播放
 *   - 不得管理 ASR 或录音
 *   - 不得管理会话生命周期或 UI 状态
 *
 * 协作方:
 *   - LLMStreamService → 持有，执行流式 LLM 调用
 *   - StorySession → 被它创建和管理
 */
import { logger } from '../utils/logger.js'
import { state } from '../runtime/state.js'
import { Messages } from '../utils/messages'
import { LLMStreamService, LLMConfig } from './llm.stream.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'

export interface StoryResult {
  storyId: string
  title: string
  text: string
  paragraphs: string[]
  audioUrls: string[]
  paragraphCount: number
  status: string
}

export interface StoryGeneratorCallbacks {
  onParagraph?: (paragraph: string, index: number) => void
  onComplete?: (result: StoryResult) => void
  onError?: (error: string) => void
}

export class StoryGenerator {
  private callbacks: StoryGeneratorCallbacks
  private streamService: LLMStreamService
  private paragraphs: string[] = []
  private fullText: string = ''
  private llmConfig: LLMConfig | null = null
  private storyId: string = ''

  constructor(callbacks?: StoryGeneratorCallbacks) {
    this.callbacks = callbacks || {}
    this.streamService = new LLMStreamService()
    logger.debug('StoryGenerator', 'created', {})
  }

  setCallbacks(callbacks: StoryGeneratorCallbacks): void {
    this.callbacks = callbacks
  }

  setLLMConfig(config: LLMConfig): void {
    this.llmConfig = config
  }

  async preloadConfig(): Promise<void> {
    if (this.llmConfig) return
    try {
      const config = await this.getLLMConfig()
      if (config) this.llmConfig = config
    } catch (e) {
      logger.warn('StoryGenerator', 'preloadConfig failed', e)
    }
  }

  abort(): void {
    logger.debug('StoryGenerator', 'abort', { storyId: this.storyId })
    this.streamService.abort()
  }

  async generate(prompt: string, storyId?: string): Promise<void> {
    if (storyId) this.storyId = storyId
    logger.info('StoryGenerator', 'Generate', { storyId: this.storyId, promptLength: prompt.length, hasLLmConfig: !!this.llmConfig })
    const openid = (wx as any).getStorageSync('openid') || ''
    const token = state.authToken || ''

    if (!openid || !token) {
      logger.warn('StoryGenerator', 'Generate_MissingAuth', new Error('no openid or token'), { storyId: this.storyId, hasOpenid: !!openid, hasToken: !!token })
      this.callbacks.onError?.(Messages.system.loginFirst)
      return
    }

    const llmConfig = await this.getLLMConfig()
    if (!llmConfig) {
      logger.warn('StoryGenerator', 'Generate_NoLLMConfig', new Error('llmConfig is null'), { storyId: this.storyId })
      this.callbacks.onError?.(Messages.system.llmConfigFailed)
      return
    }

    this.paragraphs = []
    this.fullText = ''

    this.streamService.setCallbacks({
      onToken: (token) => { },
      onParagraph: (para, index) => {
        logger.info('StoryGenerator', 'OnParagraph', { storyId: this.storyId, index, paraLength: para.length, paraPreview: para.substring(0, 20) })
        this.paragraphs[index] = para
        this.fullText += para
        this.callbacks.onParagraph?.(para, index)
      },
      onComplete: (fullText) => {
        logger.info('StoryGenerator', 'OnComplete', { storyId: this.storyId, paragraphCount: this.paragraphs.length, fullTextLength: fullText.length })
        this.fullText = fullText
        const storyId = 'story_' + Date.now()
        this.callbacks.onComplete?.({
          storyId,
          title: this.extractTitle(fullText),
          text: fullText,
          paragraphs: [...this.paragraphs],
          audioUrls: [],
          paragraphCount: this.paragraphs.length,
          status: 'completed'
        })
      },
      onError: (err) => {
        logger.error('StoryGenerator', 'GenerateError', new Error(err), { storyId: this.storyId, openid: !!openid })
        this.callbacks.onError?.(err)
      }
    })

    await this.streamService.generate(prompt, llmConfig, this.storyId)
  }

  private async getLLMConfig(): Promise<LLMConfig | null> {
    if (this.llmConfig) {
      return this.llmConfig
    }

    try {
      const res = await callWithRecovery('getConfig', {
        keys: ['llm_base_url', 'llm_model', 'llm_provider', 'system_prompt', 'max_story_length', 'paragraph_length']
      })
      const result = res.result || {}
      if (result.code === 0 && result.config) {
        const cfg = result.config
        const config: LLMConfig = {
          baseUrl: cfg.llm_base_url,
          model: cfg.llm_model,
          provider: cfg.llm_provider,
          maxTokens: cfg.max_story_length,
          systemPrompt: (cfg.system_prompt || ''),
          paragraphLength: cfg.paragraph_length
        }
        return config
      }
    } catch (e) {
      logger.error('StoryGenerator', 'get config failed', e, { storyId: this.storyId })
    }

    this.callbacks.onError?.(Messages.system.llmConfigRetry)
    return null
  }

  extractTitle(script: string): string {
    const firstSentence = script.split(/[.!?]/)[0]
    if (firstSentence && firstSentence.length > 2) {
      return firstSentence.substring(0, 15) + '...'
    }
    return '精彩故事'
  }
}
