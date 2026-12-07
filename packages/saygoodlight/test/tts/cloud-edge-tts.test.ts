import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CloudEdgeTTSProvider } from '../../services/tts/providers/cloud-edge-tts.provider'
const cloudRecovery = require('../../utils/cloud-recovery')
const { logger } = require('../../utils/logger.js')
import { TTSError } from '../../services/tts/types'

const ctx = { getApiKey: async () => null }

describe('CloudEdgeTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('response 是 ArrayBuffer 直接返回', async () => {
    const audio = new ArrayBuffer(32)
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({ result: audio } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'zh-CN-XiaoxiaoNeural' })
    expect(r.audio).toBe(audio)
    expect(r.bytes).toBe(32)
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('zh-CN-XiaoxiaoNeural')
  })

  it('response 是 {code:0, data:{type:"Buffer", data:[1,2,3]}} 解析为 ArrayBuffer', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: 0, data: { type: 'Buffer', data: [1, 2, 3, 4] } }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.bytes).toBe(4)
    expect(r.audio.byteLength).toBe(4)
  })

  it('response 是 {data: ArrayBuffer} 解析 resp.data', async () => {
    const audio = new ArrayBuffer(8)
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({ result: { data: audio } } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.audio).toBe(audio)
  })

  it('code=-1 + msg 含"繁忙" 归类 RATE_LIMITED', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: -1, msg: '语音合成服务繁忙，请重试' }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED', retryable: true })
    )
  })

  it('code=401 + msg 含"token" 归类 UNAUTHORIZED', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: 401, msg: 'token 无效' }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNAUTHORIZED', retryable: true })
    )
  })

  it('持续 rate_limited 重试 3 次', async () => {
    let calls = 0
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockImplementation(async () => {
      calls++
      return { result: { code: 429, msg: 'rate limit' } } as any
    })
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow()
    expect(calls).toBe(3)
  })

  it('callWithRecovery 抛 TypeError → 归类 NETWORK + retryable', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockRejectedValue(new TypeError('network fail'))
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'NETWORK', retryable: true })
    )
  })
})
