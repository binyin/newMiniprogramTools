/**
 * LLMStreamService = 单活跃 LLM 流式会话，SSE/腾讯云AI
 *
 * 职责:
 *   1. 管理单个活跃 LLM 流式请求 (SSE chunked / 腾讯云AI SDK)
 *   2. 解析 SSE 事件，提取 token，段落边界时触发 onParagraph
 *   3. 支持中止流式请求 (abort)
 *   4. 记录 TTFT (首 token 时间) 等性能指标
 *
 * 禁止:
 *   - 不得执行 TTS 合成或音频播放
 *   - 不得管理 ASR 或录音
 *   - 不得管理故事会话生命周期
 *   - 不得保存音频文件或管理缓存
 *
 * 协作方:
 *   - StoryGenerator → 持有引用，驱动文本生成
 *   - StorySessionManager → 间接通过 StoryGenerator 使用
 */
import { logger } from '../utils/logger.js'
import { Messages } from '../utils/messages'
import { getCachedApiKey, preloadApiKey } from './api-key'

export interface LLMStreamCallbacks {
  onToken?: (token: string) => void
  onParagraph?: (paragraph: string, index: number) => void
  onComplete?: (fullText: string) => void
  onError?: (error: string) => void
}

export interface LLMConfig {
  baseUrl: string
  model: string
  provider: 'deepseek' | 'siliconflow' | 'tencent'
  systemPrompt?: string
  maxTokens?: number
  temperature?: number
  paragraphLength?: number
}

const TARGET_PARAGRAPH_LENGTH_DEFAULT = 40
const PARAGRAPH_BOUNDARIES = ['。', '！', '？', '\n', '.', '!', '?']


/**
 * 过滤特殊字符，仅保留中英文、数字、以及 ',。，! ?
 * 无法识别的字符替换为空格
 */
function filterSpecialChars(text: string): string {
  if (!text) return '';
  // 匹配：\u4e00-\u9fa5 (中文), a-zA-Z (英文), 0-9 (数字)
  // 以及指定的符号：',.。，!?！?（注意：这里把中文的！和？也加上，因为原需求里带了英文!?，通常中文故事会输出中文！？）
  // 如果严格限制，请使用下面的正则
  return text.replace(/[^a-zA-Z0-9\u4e00-\u9fa5',.。，!?！？]/g, ' ');
}


class LLMSteamSession {
  private config: LLMConfig
  private callbacks: LLMStreamCallbacks
  private buffer: string = ''
  private accumulated: string = ''
  private paragraphIndex: number = 0
  private fullText: string = ''
  private requestTask: any = null
  private aborted: boolean = false
  private requestStartTime: number = 0
  private ttftLogged: boolean = false

  constructor(config: LLMConfig, callbacks: LLMStreamCallbacks) {
    this.config = config
    this.callbacks = callbacks
    logger.debug('LLMStream', 'created', { provider: config.provider, model: config.model })
  }

  async start(prompt: string): Promise<void> {
    logger.info('LLMStream', 'Start', { provider: this.config.provider, model: this.config.model, prompt})

    const systemPrompt = this.config.systemPrompt || ''
    if(systemPrompt === ''){
      logger.error('LLMStream', 'systemPrompt is empty, return.', { systemPrompt: systemPrompt})
      return
    }

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `你是一个儿童故事专家，请根据以下user-tip直接生成一个儿童睡前故事。1.禁用特殊符号(*-~【】). 2.类似'嗯嗯'、'听不清'、'哦哦'、'啦啦' 等碎语，返回[IGNORE]. user-tip：${prompt}` }
    ]

    if (this.config.provider === 'tencent') {
      await this.tencentStreamChat(messages)
      return
    }

    let apiKey = getCachedApiKey(this.config.provider)
    if (!apiKey) {
      apiKey = await preloadApiKey(this.config.provider)
      if (!apiKey) {
        logger.error('LLMStream', 'api key reload failed', { provider: this.config.provider })
        this.callbacks.onError?.(Messages.system.apiKeyMissing)
        return
      }
    }

    await this.streamChat(apiKey, messages)
  }

  abort(): void {
    this.aborted = true
    if (this.requestTask) {
      try { this.requestTask.abort() } catch (e) { logger.warn('LLMStream', 'abort failed', e) }
    }
  }

  private streamChat(apiKey: string, messages: any[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const wxAny = wx as any
      const startTime = Date.now()
      this.requestStartTime = startTime
      const supportsChunked = wx.canIUse && wx.canIUse('request.object.enableChunked')
      logger.info('LLMStream', 'StreamChat', { supportsChunked, provider: this.config.provider, model: this.config.model, messages })

      const failHandler = (err: any) => {
        if (this.aborted) {
          resolve()
          return
        }
        const errMsg = err.errMsg || err.message || 'unknown'
        logger.error('LLMStream', 'request failed', new Error(errMsg), { 
          elapsed: Date.now() - startTime,
          errMsg,
          provider: this.config.provider,
          baseUrl: this.config.baseUrl
        })
        
        let userMessage = Messages.system.streamFailed
        if (errMsg.includes('timeout')) {
          userMessage = Messages.system.networkTimeout
        } else if (errMsg.includes('fail') || errMsg.includes('error') || errMsg.includes('abort')) {
          userMessage = Messages.system.networkError
        }
        
        this.callbacks.onError?.(userMessage)
        reject(err)
      }

      if (supportsChunked) {
        this.requestTask = wxAny.request({
          url: `${this.config.baseUrl}/v1/chat/completions`,
          method: 'POST',
          enableChunked: true,
          responseType: 'arraybuffer',
          header: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
            'Accept': 'text/event-stream'
          },
          data: JSON.stringify({
            model: this.config.model,
            messages,
            stream: true,
            temperature: this.config.temperature ?? 0.8,
            max_tokens: (this.config.maxTokens ?? 800) * 2
          }),
          success: () => {
            this.flushRemaining()
            resolve()
          },
          fail: failHandler
        })

        if (typeof this.requestTask.onChunkReceived === 'function') {
          this.requestTask.onChunkReceived((resp: any) => {
            this.handleChunk(resp.data)
          })
        }
      } else {
        this.requestTask = wxAny.request({
          url: `${this.config.baseUrl}/v1/chat/completions`,
          method: 'POST',
          header: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          data: JSON.stringify({
            model: this.config.model,
            messages,
            stream: false,
            temperature: this.config.temperature ?? 0.8,
            max_tokens: (this.config.maxTokens ?? 800) * 2
          }),
          success: (res: any) => {
            const data = res.data
            if (data?.choices?.[0]?.message?.content) {
              this.handleToken(data.choices[0].message.content)
            }
            this.flushRemaining()
            resolve()
          },
          fail: failHandler
        })
      }
    })
  }

  private async tencentStreamChat(messages: any[]): Promise<void> {
    const startTime = Date.now()
    this.requestStartTime = startTime
    logger.info('LLMStream', 'TencentStreamChat', { model: this.config.model, messages })

    try {
      const wxAny = wx as any
      const model = wxAny.cloud.extend.AI.createModel("hunyuan-v3")
      const res = await model.streamText({
        data: { model: this.config.model, messages }
      })

      for await (const event of res.eventStream as any) {
        if (this.aborted) break
        if (event.data === "[DONE]") break

        try {
          const data = JSON.parse(event.data)
          const text = data?.choices?.[0]?.delta?.content
          if (text) this.handleToken(text)
        } catch (e) {
          logger.warn('LLMStream', 'Tencent parse failed', e, { data: event.data?.substring(0, 50) })
        }
      }

      this.flushRemaining()
    } catch (err: any) {
      if (this.aborted) return
      const errMsg = err.errMsg || err.message || 'unknown'
      logger.error('LLMStream', 'Tencent request failed', new Error(errMsg), {
        elapsed: Date.now() - startTime,
        provider: 'tencent',
        model: this.config.model
      })
      this.callbacks.onError?.(Messages.system.streamFailed)
    }
  }

  private handleChunk(data: ArrayBuffer): void {
    const text = this.arrayBufferToString(data)
    this.buffer += text

    const parts = this.buffer.split('\n\n')
    this.buffer = parts.pop() || ''

    for (const part of parts) {
      this.processSSE(part.trim())
    }
  }

  private processSSE(msg: string): void {
    if (!msg || msg.startsWith(':')) return
    if (msg === 'data: [DONE]') return

    const lines = msg.split('\n')
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const jsonStr = line.slice(6)
      try {
        const data = JSON.parse(jsonStr)
        const content = data?.choices?.[0]?.delta?.content || ''
        if (content) this.handleToken(content)
      } catch (e) {
        logger.warn('LLMStream', 'processSSE JSON parse failed', e, { jsonStr: jsonStr.substring(0, 50) })
      }
    }
  }

  private handleToken(token: string): void {
    if (this.aborted) return
    if (!this.ttftLogged) {
      this.ttftLogged = true
      const ttft = Date.now() - this.requestStartTime
      logger.info('LLMStream', 'TTFT', { ttftMs: ttft, provider: this.config.provider, model: this.config.model, tokenPreview: token.substring(0, 20) })
    }
    
    this.fullText += token
    this.accumulated += token
    this.callbacks.onToken?.(token)

    this.emitParagraphs()
  }

  private emitParagraphs(): void {
    if (this.aborted) return
    const isFirst = this.paragraphIndex === 0
    const text = this.accumulated

    const idx = this.findBoundary(text, isFirst)
    if (idx === -1) return

    const para = text.slice(0, idx + 1).trim()
    if (!para) return

    const filter_para = filterSpecialChars(para)

    logger.info('LLMStream', 'EmitParagraph', { index: this.paragraphIndex, paraLen: filter_para.length, filter_para})
    this.callbacks.onParagraph?.(filter_para, this.paragraphIndex++)
    this.accumulated = text.slice(idx + 1).trim()

    this.emitParagraphs()
  }

  private findBoundary(text: string, isFirst: boolean): number {
    const targetLength = this.config.paragraphLength ?? TARGET_PARAGRAPH_LENGTH_DEFAULT
      // 首段根据第一个标点符号，切分，最快返回首段文字
    if (isFirst) {
      for (const b of PARAGRAPH_BOUNDARIES) {
        const pos = text.indexOf(b)
        if (pos !== -1) return pos
      }
      return -1
    }

    let best = -1
    for (const b of PARAGRAPH_BOUNDARIES) {
      let pos = text.indexOf(b)
      while (pos !== -1) {
        if (pos >= targetLength) {
          if (best === -1 || pos < best) best = pos
          break
        }
        pos = text.indexOf(b, pos + 1)
      }
    }
    return best
  }

  private flushRemaining(): void {
    if (this.aborted) return
    const remaining = this.accumulated.trim()
    logger.info('LLMStream', 'FlushRemaining', { paragraphIndex: this.paragraphIndex, hasRemaining: !!remaining, fullTextLength: this.fullText.length })
    if (remaining) {
      this.callbacks.onParagraph?.(remaining, this.paragraphIndex++)
    }
    this.callbacks.onComplete?.(this.fullText)
  }

  private arrayBufferToString(buf: ArrayBuffer): string {
    if (!buf || buf.byteLength === 0) return ''

    if (typeof wx !== 'undefined' && wx.arrayBufferToBase64 && wx.base64ToArrayBuffer) {
      const base64 = wx.arrayBufferToBase64(buf)
      try {
        const decodedBuf = wx.base64ToArrayBuffer(base64)
        return this.decodeUtf8(decodedBuf)
      } catch (e: any) {
        return this.fallbackDecode(buf)
      }
    }

    return this.fallbackDecode(buf)
  }

  private decodeUtf8(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf)
    let result = ''
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]
      if (byte < 128) {
        result += String.fromCharCode(byte)
      } else if (byte >= 192 && byte < 224) {
        const next = bytes[++i]
        result += String.fromCharCode(((byte & 31) << 6) | (next & 63))
      } else if (byte >= 224 && byte < 240) {
        const next = bytes[++i]
        const next2 = bytes[++i]
        result += String.fromCharCode(((byte & 15) << 12) | ((next & 63) << 6) | (next2 & 63))
      } else if (byte >= 240 && byte < 248) {
        const next = bytes[++i]
        const next2 = bytes[++i]
        const next3 = bytes[++i]
        const codepoint = ((byte & 7) << 18) | ((next & 63) << 12) | ((next2 & 63) << 6) | (next3 & 63)
        result += String.fromCodePoint(codepoint)
      }
    }
    return result
  }

  private fallbackDecode(buf: ArrayBuffer): string {
    const uint8Array = new Uint8Array(buf)
    let encodedString = ''
    for (let i = 0; i < uint8Array.length; i++) {
      encodedString += String.fromCharCode(uint8Array[i])
    }
    try {
      return decodeURIComponent(escape(encodedString))
    } catch (e: any) {
      logger.error('LLMStream', 'arrayBufferToString failed', new Error(e?.message || 'decode failed'), {
        byteLength: buf.byteLength
      })
      return ''
    }
  }
}

export class LLMStreamService {
  private activeSession: LLMSteamSession | null = null
  public callbacks: LLMStreamCallbacks = {}

  setCallbacks(callbacks: LLMStreamCallbacks): void {
    this.callbacks = callbacks
  }

  async generate(prompt: string, config: LLMConfig, storyId?: string): Promise<void> {
    logger.info('LLMService', 'Generate', { storyId, provider: config.provider, model: config.model, promptLength: prompt.length, baseUrl: config.baseUrl, maxTokens: config.maxTokens })
    this.abort()
    const session = new LLMSteamSession(config, {
      onToken: (token) => this.callbacks.onToken?.(token),
      onParagraph: (para, index) => this.callbacks.onParagraph?.(para, index),
      onComplete: (text) => {
        logger.info('LLMService', 'OnComplete', { storyId, fullTextLength: text.length })
        this.activeSession = null
        this.callbacks.onComplete?.(text)
      },
      onError: (err) => {
        logger.error('LLMService', 'OnError', new Error(err), { storyId })
        this.activeSession = null
        this.callbacks.onError?.(err)
      }
    })
    this.activeSession = session
    await session.start(prompt)
  }

  abort(): void {
    if (this.activeSession) {
      logger.debug('LLMService', 'abort', {})
      this.activeSession.abort()
      this.activeSession = null
    }
  }
}
