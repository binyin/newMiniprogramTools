import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PublicSiliconFlowTTSProvider } from '../../services/tts/providers/siliconflow-public.provider'
import { CustomSiliconFlowTTSProvider } from '../../services/tts/providers/siliconflow-custom.provider'
import * as apiKey from '../../services/api-key'
const { logger } = require('../../utils/logger.js')
import { TTSError } from '../../services/tts/types'

const ctx = { getApiKey: async (_p: string) => 'fake-key' }

function mockWxRequestSuccess(data: any) {
  ;(wx as any).request = vi.fn(({ success }: any) => success({ statusCode: 200, data }))
}

function mockWxRequestFail(err: Error) {
  ;(wx as any).request = vi.fn(({ fail }: any) => fail(err))
}

describe('PublicSiliconFlowTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('正常请求返回 audio + voiceKind=public', async () => {
    mockWxRequestSuccess(new ArrayBuffer(64))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'alex' })
    expect(r.bytes).toBe(64)
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('alex')
  })

  it('传 voice 字段 (不是 references)', async () => {
    const reqSpy = vi.fn()
    ;(wx as any).request = (opts: any) => {
      reqSpy(opts.data)
      opts.success({ statusCode: 200, data: new ArrayBuffer(8) })
    }
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await p.synthesize({ text: 'hi', voice: 'alex', speed: 1.2 })
    expect(reqSpy).toHaveBeenCalledWith(expect.objectContaining({
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      voice: 'alex',
      input: 'hi',
      speed: 1.2,
      response_format: 'mp3'
    }))
    expect(reqSpy.mock.calls[0][0].references).toBeUndefined()
  })
})

describe('CustomSiliconFlowTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('用户预置音色: uri 直接放 voice 字段 (不用 references)', async () => {
    const reqSpy = vi.fn()
    ;(wx as any).request = (opts: any) => {
      reqSpy(opts.data)
      opts.success({ statusCode: 200, data: new ArrayBuffer(8) })
    }
    const p = new CustomSiliconFlowTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'speech:abc123' })
    expect(reqSpy).toHaveBeenCalledWith(expect.objectContaining({
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      voice: 'speech:abc123',
      input: 'hi',
      response_format: 'mp3'
    }))
    expect(reqSpy.mock.calls[0][0].references).toBeUndefined()
    expect(r.voiceKind).toBe('custom')
    expect(r.voiceUsed).toBe('speech:abc123')
  })
})

describe('SiliconFlowBaseTTSProvider 错误分类', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('请求失败含 "401" → UNAUTHORIZED (retryable=false)', async () => {
    mockWxRequestFail(new Error('request fail 401 unauthorized'))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNAUTHORIZED', retryable: false })
    )
  })

  it('请求失败含 "429" → RATE_LIMITED + 重试', async () => {
    let calls = 0
    ;(wx as any).request = vi.fn(({ fail }: any) => {
      calls++
      fail(new Error('HTTP 429 rate limit'))
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    expect(calls).toBe(3)
  })

  it('空音频 → UNKNOWN + retryable (重试 3 次)', async () => {
    let calls = 0
    ;(wx as any).request = vi.fn(({ success }: any) => {
      calls++
      success({ data: new ArrayBuffer(0) })
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    expect(calls).toBe(3)
  })

  it('api key 未配置 → INVALID_PARAM 不重试', async () => {
    const p = new PublicSiliconFlowTTSProvider({ getApiKey: async () => null })
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrowError(
      expect.objectContaining({ code: 'INVALID_PARAM', retryable: false })
    )
  })

  it('HTTP 4xx 错误状态码 → 抛 TTSError，不把错误 body 当音频返回', async () => {
    const errBody = new ArrayBuffer(69)
    ;(wx as any).request = vi.fn(({ success }: any) => {
      success({ statusCode: 400, data: errBody })
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
  })
})

describe('SiliconFlowBaseTTSProvider 日志合规 (log-std.md)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
    vi.spyOn(logger, 'error').mockImplementation(() => {})
    vi.spyOn(logger, 'debug').mockImplementation(() => {})
  })

  function encodeBody(text: string): ArrayBuffer {
    const enc = new TextEncoder()
    return enc.encode(text).buffer
  }

  it('非2xx响应时 warn 日志含 statusCode + body 预览 (§1 错误必带上下文)', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    ;(wx as any).request = vi.fn(({ success }: any) => {
      success({ statusCode: 400, data: encodeBody('{"error":"voice not ready"}') })
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    const httpErrCall = warnSpy.mock.calls.find(c => c[1] === 'CallSiliconflow_HttpError')
    expect(httpErrCall).toBeDefined()
    expect(httpErrCall[2]).toMatchObject({ statusCode: 400 })
    expect(httpErrCall[2].bodyPreview).toContain('voice not ready')
  })

  it('wx.request fail 时 error 日志含请求参数 (§3.3 fail 回调必须记录日志)', async () => {
    const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
    mockWxRequestFail(new Error('network down'))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    const failCall = errSpy.mock.calls.find(c => c[1] === 'CallSiliconflow_RequestFail')
    expect(failCall).toBeDefined()
    expect(failCall[3]).toMatchObject({ voice: 'alex', textLength: 2 })
  })

  it('调用前 debug 日志含请求参数 (§3.6 关键业务函数要有 debug 日志)', async () => {
    const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => {})
    mockWxRequestSuccess(new ArrayBuffer(64))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await p.synthesize({ text: 'hi', voice: 'alex' })
    const startCall = debugSpy.mock.calls.find(c => c[1] === 'CallSiliconflow_RequestStart')
    expect(startCall).toBeDefined()
    expect(startCall[2]).toMatchObject({ voice: 'alex', textLength: 2 })
  })
})
