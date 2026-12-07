// services/tts/providers/cloud-edge-tts.provider.ts

import { logger } from '../../../utils/logger.js'
import { state } from '../../../runtime/state.js'
import { callWithRecovery } from '../../../utils/cloud-recovery.js'
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

export class CloudEdgeTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'cloud'
  private readonly functionName = 'edge-tts-proxy'

  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'public'
  }> {
    const openid = (wx as any).getStorageSync('openid') || ''
    const token = state.authToken || ''

    const result = await callWithRecovery(this.functionName, {
      text: req.text,
      voice: req.voice,
      speed: req.speed ?? 1.0,
      openid,
      token
    })

    const cloudResult = result.result
    if (cloudResult instanceof ArrayBuffer) {
      return { audio: cloudResult, voiceUsed: req.voice, voiceKind: 'public' }
    }
    const resp = cloudResult || {}
    if (resp.data instanceof ArrayBuffer) {
      return { audio: resp.data, voiceUsed: req.voice, voiceKind: 'public' }
    }
    if (resp.code === 0 && resp.data?.type === 'Buffer' && Array.isArray(resp.data.data)) {
      return { audio: new Uint8Array(resp.data.data).buffer, voiceUsed: req.voice, voiceKind: 'public' }
    }
    if (resp.code !== 0) {
      throw this.makeBizError(resp.code, resp.msg, resp.error)
    }
    throw new TTSError('cloud', 'UNKNOWN', 'TTS returned no audio data', false)
  }

  private makeBizError(code: number, msg?: string, err?: string): TTSError {
    const detail = msg || err || `cloud TTS error code=${code}`
    if (code === 401 || detail.includes('token')) {
      return new TTSError('cloud', 'UNAUTHORIZED', detail, true, code)
    }
    if (code === 429 || detail.includes('繁忙') || detail.includes('rate')) {
      return new TTSError('cloud', 'RATE_LIMITED', detail, true, code)
    }
    return new TTSError('cloud', 'UNKNOWN', detail, true, code)
  }

  protected classifyError(e: unknown): TTSError {
    if (e instanceof TTSError) return e
    const msg = String((e as any)?.message || e)
    if (msg.includes('token') || msg.includes('401')) {
      return new TTSError('cloud', 'UNAUTHORIZED', msg, true, undefined, e)
    }
    if (msg.includes('rate') || msg.includes('繁忙') || msg.includes('429')) {
      return new TTSError('cloud', 'RATE_LIMITED', msg, true, undefined, e)
    }
    if (msg.includes('network') || msg.includes('fail') || msg.includes('timeout')) {
      return new TTSError('cloud', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('cloud', 'UNKNOWN', msg, true, undefined, e)
  }
}
