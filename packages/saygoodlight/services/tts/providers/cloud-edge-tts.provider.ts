// services/tts/providers/cloud-edge-tts.provider.ts

import { apiRequest } from '../../http-client.js'
import { BaseTTSProvider } from '../base'
import type { TTSRequest, TtsProviderType } from '../types'
import { TTSError } from '../types'

/** 参数类错误文案（服务端 400 返回 code=-1，需要按文案识别为非重试） */
const INVALID_PARAM_HINTS = ['不能为空', '文本过长', '参数']

export class CloudEdgeTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'cloud'

  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'public'
  }> {
    const res: any = await apiRequest('/tts/edge', {
      method: 'POST',
      data: { text: req.text, voice: req.voice, speed: req.speed ?? 1.0 },
      responseType: 'arraybuffer'
    })

    if (res instanceof ArrayBuffer) {
      return { audio: res, voiceUsed: req.voice, voiceKind: 'public' }
    }
    if (res && (res.code !== undefined || res.error)) {
      throw this.makeBizError(res.code, res.error || res.msg)
    }
    throw new TTSError('cloud', 'UNKNOWN', 'TTS returned no audio data', false)
  }

  private makeBizError(code: number | undefined, err?: string): TTSError {
    const detail = err || `cloud TTS error code=${code}`
    if (code === 401 || detail.includes('token') || detail.includes('登录')) {
      return new TTSError('cloud', 'UNAUTHORIZED', detail, true, code)
    }
    if (code === 429 || detail.includes('繁忙') || detail.includes('频繁') || detail.includes('rate')) {
      return new TTSError('cloud', 'RATE_LIMITED', detail, true, code)
    }
    if (code === 400 || INVALID_PARAM_HINTS.some((hint) => detail.includes(hint))) {
      return new TTSError('cloud', 'INVALID_PARAM', detail, false, code)
    }
    return new TTSError('cloud', 'UNKNOWN', detail, true, code)
  }

  protected classifyError(e: unknown): TTSError {
    if (e instanceof TTSError) return e
    const msg = String((e as any)?.message || e)
    if (msg.includes('token') || msg.includes('401') || msg.includes('登录已过期')) {
      return new TTSError('cloud', 'UNAUTHORIZED', msg, true, undefined, e)
    }
    if (msg.includes('rate') || msg.includes('繁忙') || msg.includes('429')) {
      return new TTSError('cloud', 'RATE_LIMITED', msg, true, undefined, e)
    }
    if (msg.includes('network') || msg.includes('fail') || msg.includes('timeout') || msg.includes('HTTP 5')) {
      return new TTSError('cloud', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('cloud', 'UNKNOWN', msg, true, undefined, e)
  }
}
