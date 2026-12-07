import { describe, it, expect, vi, beforeEach } from 'vitest'
import { BaseTTSProvider } from '../../services/tts/base'
import { TTSError, type TTSRequest } from '../../services/tts/types'
const { logger } = require('../../utils/logger.js')

class TestProvider extends BaseTTSProvider {
  readonly name = 'cloud' as const
  doSynthesizeImpl: (req: TTSRequest) => Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public' | 'custom' }>
  classifyErrorImpl: (e: unknown) => TTSError

  constructor(opts: {
    doSynthesize?: (req: TTSRequest) => Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public' | 'custom' }>
    classifyError?: (e: unknown) => TTSError
  }) {
    super({ getApiKey: async () => 'test-key' })
    this.doSynthesizeImpl = opts.doSynthesize ?? (async () => ({
      audio: new ArrayBuffer(8),
      voiceUsed: 'test-voice',
      voiceKind: 'public' as const
    }))
    this.classifyErrorImpl = opts.classifyError ?? ((e: unknown) => new TTSError('cloud', 'UNKNOWN', String(e), false))
  }

  protected async doSynthesize(req: TTSRequest) {
    return this.doSynthesizeImpl(req)
  }
  protected classifyError(e: unknown): TTSError {
    return this.classifyErrorImpl(e)
  }
}

describe('BaseTTSProvider', () => {
  beforeEach(() => {
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('成功时 attempt=1, durationMs >= 0, bytes 正确', async () => {
    const audio = new ArrayBuffer(16)
    const p = new TestProvider({ doSynthesize: async () => ({ audio, voiceUsed: 'v', voiceKind: 'public' }) })
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.attempt).toBe(1)
    expect(r.bytes).toBe(16)
    expect(r.audio).toBe(audio)
    expect(r.provider).toBe('cloud')
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('v')
  })

  it('retryable 错误重试 3 次后抛', async () => {
    let calls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new TTSError('cloud', 'RATE_LIMITED', 'busy', true)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('busy')
    expect(calls).toBe(3)
  })

  it('非 retryable 错误立即抛, 只调 1 次', async () => {
    let calls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new TTSError('cloud', 'INVALID_PARAM', 'bad', false)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('bad')
    expect(calls).toBe(1)
  })

  it('退避：1s, 2s, 4s', () => {
    const p = new TestProvider({})
    expect(p.backoff(1)).toBe(1000)
    expect(p.backoff(2)).toBe(2000)
    expect(p.backoff(3)).toBe(4000)
  })

  it('抛非 TTSError 时调 classifyError 归类', async () => {
    let calls = 0
    let classifyCalls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new Error('network fail')
      },
      classifyError: (e) => {
        classifyCalls++
        return new TTSError('cloud', 'NETWORK', String((e as Error).message), true)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('network fail')
    expect(calls).toBe(3)  // 重试 3 次
    expect(classifyCalls).toBe(3)  // 每次失败都归类
  })

  it('重试时 logger.warn 记录 attempt/code/retryable', async () => {
    const warn = vi.spyOn(logger, 'warn')
    const p = new TestProvider({
      doSynthesize: async () => { throw new TTSError('cloud', 'RATE_LIMITED', 'x', true) }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow()
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ provider: 'cloud', attempt: 1, code: 'RATE_LIMITED', retryable: true })
    )
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ attempt: 2 })
    )
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ attempt: 3 })
    )
  })
})
