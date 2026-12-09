/**
 * CloudEdgeTTSProvider 测试（Task 17 / R191 / R192）
 * - 传输层：apiRequest('/tts/edge', {method POST, data, responseType arraybuffer})
 * - 2xx ArrayBuffer 直接返回
 * - 4xx JSON 对象按 code/error 分类；5xx 由 http-client 抛错后归为可重试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { CloudEdgeTTSProvider } = require('../../services/tts/providers/cloud-edge-tts.provider.js')
const httpClient = require('../../services/http-client.js')
const { logger } = require('../../utils/logger.js')

const ctx = { getApiKey: async () => null }

function mockApi(impl: (...args: any[]) => Promise<any>) {
  return vi.spyOn(httpClient, 'apiRequest').mockImplementation(impl as any)
}

describe('CloudEdgeTTSProvider（HTTP /tts/edge）', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('请求参数：路径 /tts/edge、POST、text/voice/speed、arraybuffer', async () => {
    const audio = new ArrayBuffer(32)
    const api = mockApi(async () => audio)

    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'zh-CN-XiaoxiaoNeural', speed: 1.2 })

    expect(r.audio).toBe(audio)
    expect(r.bytes).toBe(32)
    expect(r.voiceKind).toBe('public')
    expect(api).toHaveBeenCalledWith('/tts/edge', {
      method: 'POST',
      data: { text: 'hi', voice: 'zh-CN-XiaoxiaoNeural', speed: 1.2 },
      responseType: 'arraybuffer'
    })
  })

  it('2xx ArrayBuffer 直接返回（无 Buffer 兼容分支）', async () => {
    const audio = new ArrayBuffer(8)
    mockApi(async () => audio)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.audio).toBe(audio)
  })

  it('4xx 429 → RATE_LIMITED，重试 3 次', async () => {
    let calls = 0
    mockApi(async () => {
      calls++
      return { code: 429, error: '请求过于频繁，请稍后再试', retry_after: 3 }
    })
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toMatchObject({
      code: 'RATE_LIMITED', retryable: true
    })
    expect(calls).toBe(3)
  })

  it('4xx 400 参数错误 → INVALID_PARAM，不重试', async () => {
    let calls = 0
    mockApi(async () => {
      calls++
      return { code: -1, error: 'text 不能为空' }
    })
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toMatchObject({
      code: 'INVALID_PARAM', retryable: false
    })
    expect(calls).toBe(1)
  })

  it('5xx 抛错 → 归类为可重试（NETWORK/UNKNOWN）', async () => {
    mockApi(async () => {
      throw new Error('[http] POST /tts/edge failed: HTTP 503 upstream unavailable')
    })
    const p = new CloudEdgeTTSProvider(ctx)
    const err: any = await p.synthesize({ text: 'hi', voice: 'v' }).catch((e: any) => e)
    expect(['NETWORK', 'UNKNOWN']).toContain(err.code)
    expect(err.retryable).toBe(true)
  })

  it('网络失败（TypeError）→ NETWORK + retryable', async () => {
    mockApi(async () => { throw new TypeError('network fail') })
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toMatchObject({
      code: 'NETWORK', retryable: true
    })
  })
})
