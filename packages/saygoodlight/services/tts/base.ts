/**
 * BaseTTSProvider = TTS Provider 基类：token 刷新+错误包装
 *
 * 职责:
 *   1. 提供 token 刷新抽象方法 (refreshToken)
 *   2. 包装子类错误为 TTSError
 *   3. 提供通用的错误处理模板
 *
 * 禁止:
 *   - 不得包含具体合成逻辑（由子类实现）
 *   - 不得管理音频播放或队列
 *
 * 协作方:
 *   - ITTSProvider → 实现其接口
 *   - 子类 (CloudEdgeTTSProvider, SiliconFlowBaseProvider 等) → 继承本类
 */
import { logger } from '../../utils/logger.js'
import type { ITTSProvider } from './interface'
import type { TTSProviderType, TTSRequest, TTSResult, VoiceKind } from './types'
import { TTSError } from './types'

export interface TTSProviderDeps {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export abstract class BaseTTSProvider implements ITTSProvider {
  abstract readonly name: TtsProviderType
  protected abstract doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: VoiceKind
  }>
  protected abstract classifyError(e: unknown): TTSError

  constructor(protected deps: TTSProviderDeps) {}

  async synthesize(req: TTSRequest): Promise<TTSResult> {
    const start = Date.now()
    let lastErr: TTSError | undefined

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        logger.info('TTS', 'Provider_SynthesizeStart', {
          provider: this.name,
          attempt,
          textLength: req.text.length,
          voice: req.voice
        })
        const { audio, voiceUsed, voiceKind } = await this.doSynthesize(req)
        const result: TTSResult = {
          audio,
          provider: this.name,
          voiceKind,
          voiceUsed,
          durationMs: Date.now() - start,
          bytes: audio.byteLength,
          attempt
        }
        logger.info('TTS', 'Provider_SynthesizeSuccess', {
          provider: this.name,
          attempt,
          durationMs: result.durationMs,
          bytes: result.bytes
        })
        return result
      } catch (e) {
        lastErr = e instanceof TTSError ? e : this.classifyError(e)
        logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', {
          provider: this.name,
          attempt,
          code: lastErr.code,
          retryable: lastErr.retryable,
          message: lastErr.message
        })
        if (!lastErr.retryable || attempt === 3) throw lastErr
        await sleep(this.backoff(attempt))
      }
    }
    throw lastErr!
  }

  protected backoff(attempt: number): number {
    return 1000 * Math.pow(2, attempt - 1)
  }
}
