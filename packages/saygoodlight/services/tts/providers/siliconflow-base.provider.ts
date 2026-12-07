// services/tts/providers/siliconflow-base.provider.ts

import { logger } from '../../../utils/logger.js'
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

function decodeBodyPreview(buf: ArrayBuffer): string {
  if (!buf || buf.byteLength === 0) return ''
  const bytes = new Uint8Array(buf).slice(0, 200)
  try {
    return String.fromCharCode.apply(null, Array.from(bytes))
  } catch {
    return `<${buf.byteLength} bytes>`
  }
}

export abstract class SiliconFlowBaseTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'siliconflow'
  protected readonly baseUrl = 'https://api.siliconflow.cn'
  protected readonly model = 'FunAudioLLM/CosyVoice2-0.5B'

  protected async getApiKey(): Promise<string> {
    const key = await this.deps.getApiKey('siliconflow')
    if (!key) {
      throw new TTSError('siliconflow', 'INVALID_PARAM', 'API key not configured', false)
    }
    return key
  }

  protected async callSiliconflow(req: TTSRequest, body: Record<string, any>): Promise<ArrayBuffer> {
    const apiKey = await this.getApiKey()
    logger.debug('TTS', 'CallSiliconflow_RequestStart', { voice: req.voice, textLength: req.text.length, model: this.model })
    try {
      const res = await this.requestSiliconflow(apiKey, body)
      return this.validateTtsResponse(res, req)
    } catch (e) {
      if (e instanceof TTSError) throw e
      logger.error('TTS', 'CallSiliconflow_RequestFail', e, { voice: req.voice, textLength: req.text.length })
      throw e
    }
  }

  private requestSiliconflow(apiKey: string, body: Record<string, any>): Promise<any> {
    return new Promise((resolve, reject) => {
      ;(wx as any).request({
        url: `${this.baseUrl}/v1/audio/speech`,
        method: 'POST',
        responseType: 'arraybuffer',
        header: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        data: body,
        success: resolve,
        fail: reject
      })
    })
  }

  private validateTtsResponse(res: any, req: TTSRequest): ArrayBuffer {
    if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
      const bodyPreview = decodeBodyPreview(res.data)
      logger.warn('TTS', 'CallSiliconflow_HttpError', { statusCode: res.statusCode, bodyPreview, voice: req.voice })
      throw new TTSError('siliconflow', 'UNKNOWN', `HTTP ${res.statusCode}: ${bodyPreview}`, true, res.statusCode)
    }
    if (!res.data || res.data.byteLength === 0) {
      throw new TTSError('siliconflow', 'UNKNOWN', 'TTS returned empty audio data', true)
    }
    return res.data
  }

  protected classifyError(e: unknown): TTSError {
    if (e instanceof TTSError) return e
    const msg = String((e as any)?.message || e)
    if (msg.includes('401') || msg.includes('unauthorized')) {
      return new TTSError('siliconflow', 'UNAUTHORIZED', msg, false, undefined, e)
    }
    if (msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) {
      return new TTSError('siliconflow', 'RATE_LIMITED', msg, true, undefined, e)
    }
    if (msg.includes('network') || msg.includes('timeout')) {
      return new TTSError('siliconflow', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('siliconflow', 'UNKNOWN', msg, true, undefined, e)
  }
}
