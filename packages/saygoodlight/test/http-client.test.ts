/**
 * HTTP 客户端契约测试（Task 16 / R179-R181）
 * - 鉴权头注入：X-App-Id / Authorization / Content-Type
 * - 401 自动刷新并只重放一次；并发 401 复用同一次刷新
 * - 4xx 不抛错（调用点判 code）；5xx / 网络失败才抛错
 * - arraybuffer / 空 body / code !== 0 的 2xx 正常返回
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// 显式走转译产物 .js，保证测试与运行时使用同一个模块单例（state / http-client）
const { configureHttpClient, apiRequest, getApiBaseUrl } = require('../services/http-client.js')

type Responder = (opts: any) => any

/** 覆盖 setupWxMock 的默认 wx.request，按 responder 返回响应 */
function mockRequest(responder: Responder) {
  const fn = vi.fn((opts: any) => {
    const result = responder(opts)
    opts.success({ statusCode: 200, header: {}, ...result })
  })
  ;(global as any).wx.request = fn
  return fn
}

function configure(overrides: { getToken?: () => string | null; refresh?: () => Promise<string | null> } = {}) {
  const session = {
    getToken: overrides.getToken || (() => 'tok'),
    refresh: overrides.refresh || (vi.fn(async () => 'new-token') as any)
  }
  configureHttpClient({ baseUrl: 'https://api.test', appId: 'wx-app', session })
  return session
}

beforeEach(() => {
  configure()
})

describe('http-client 请求构造', () => {
  it('未配置时调用 apiRequest 抛 client not configured', async () => {
    const modulePath = require.resolve('../services/http-client.js')
    delete require.cache[modulePath]
    const fresh = require(modulePath)
    await expect(fresh.apiRequest('/x')).rejects.toThrow('[http] client not configured')
  })

  it('configureHttpClient 校验 baseUrl/appId/session 非空', () => {
    expect(() => configureHttpClient({ baseUrl: '', appId: 'a', session: { getToken: () => null, refresh: async () => null } })).toThrow()
    expect(() => configureHttpClient({ baseUrl: 'https://a', appId: '', session: { getToken: () => null, refresh: async () => null } })).toThrow()
    expect(() => configureHttpClient({ baseUrl: 'https://a', appId: 'a', session: null as any })).toThrow()
  })

  it('拼接 baseUrl + /api/v1/path，并注入 X-App-Id / Authorization / Content-Type', async () => {
    const fn = mockRequest(() => ({ data: { code: 0, ok: true } }))

    const res = await apiRequest('/users/me')

    expect(res).toEqual({ code: 0, ok: true })
    const opts = fn.mock.calls[0][0]
    expect(opts.url).toBe('https://api.test/api/v1/users/me')
    expect(opts.header['X-App-Id']).toBe('wx-app')
    expect(opts.header.Authorization).toBe('Bearer tok')
    expect(opts.header['Content-Type']).toBe('application/json')
    expect(opts.method).toBe('GET')
    expect(opts.timeout).toBe(30000)
    expect(getApiBaseUrl()).toBe('https://api.test')
  })

  it('无 token 时不带 Authorization；method 统一大写；可覆盖 timeout / data / headers', async () => {
    configure({ getToken: () => null })
    const fn = mockRequest(() => ({ data: { code: 0 } }))

    await apiRequest('/things', { method: 'post', data: { a: 1 }, timeout: 1234, headers: { 'X-Trace': 't1' } })

    const opts = fn.mock.calls[0][0]
    expect(opts.method).toBe('POST')
    expect(opts.header.Authorization).toBeUndefined()
    expect(opts.header['X-Trace']).toBe('t1')
    expect(opts.data).toEqual({ a: 1 })
    expect(opts.timeout).toBe(1234)
  })
})

describe('http-client 响应语义', () => {
  it('2xx 且 code !== 0 时正常返回 body', async () => {
    mockRequest(() => ({ data: { code: -2, error: 'business failure' } }))
    const res: any = await apiRequest('/biz')
    expect(res.code).toBe(-2)
    expect(res.error).toBe('business failure')
  })

  it('arraybuffer 返回原始 ArrayBuffer', async () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer
    const fn = mockRequest(() => ({ data: buffer }))
    const res = await apiRequest('/tts/edge', { method: 'POST', responseType: 'arraybuffer' })
    expect(res).toBe(buffer)
    expect(fn.mock.calls[0][0].responseType).toBe('arraybuffer')
  })

  it('空 body 返回 null', async () => {
    mockRequest(() => ({ data: '' }))
    await expect(apiRequest('/empty')).resolves.toBeNull()
  })

  it('4xx（403/429）解析 body 后正常返回', async () => {
    mockRequest((opts) => ({
      statusCode: opts.url.endsWith('/forbidden') ? 403 : 429,
      data: opts.url.endsWith('/forbidden') ? { code: 403, error: 'forbidden' } : { code: 429, error: 'too many' }
    }))
    const forbidden: any = await apiRequest('/forbidden')
    expect(forbidden.code).toBe(403)
    const limited: any = await apiRequest('/limited')
    expect(limited.code).toBe(429)
  })

  it('4xx body 解析失败时返回原始字符串', async () => {
    mockRequest(() => ({ statusCode: 400, data: 'plain text body' }))
    await expect(apiRequest('/bad')).resolves.toBe('plain text body')
  })

  it('4xx arraybuffer 按 UTF-8 解码并 JSON.parse（避免 TTS 把 429 JSON 当音频）', async () => {
    const body = JSON.stringify({ code: 429, error: '请求过于频繁，请稍后再试', retry_after: 3 })
    const bytes = new TextEncoder().encode(body)
    mockRequest(() => ({ statusCode: 429, data: bytes.buffer }))

    const res: any = await apiRequest('/tts/edge', { method: 'POST', responseType: 'arraybuffer' })

    expect(res).toEqual({ code: 429, error: '请求过于频繁，请稍后再试', retry_after: 3 })
  })

  it('4xx arraybuffer 非 JSON 时返回解码后的字符串', async () => {
    const bytes = new TextEncoder().encode('plain text body')
    mockRequest(() => ({ statusCode: 400, data: bytes.buffer }))

    await expect(apiRequest('/bad', { responseType: 'arraybuffer' })).resolves.toBe('plain text body')
  })

  it('5xx 抛错，信息含 method / path / status 与 body 前 500 字符', async () => {
    mockRequest(() => ({ statusCode: 500, data: 'x'.repeat(600) }))
    const err = await apiRequest('/boom', { method: 'POST' }).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toContain('POST')
    expect(err.message).toContain('/boom')
    expect(err.message).toContain('500')
    expect(err.message).toContain('x'.repeat(500))
    expect(err.message).not.toContain('x'.repeat(501))
  })

  it('2xx JSON 解析失败抛错', async () => {
    mockRequest(() => ({ data: '{not json' }))
    await expect(apiRequest('/broken-json')).rejects.toThrow(/invalid JSON/)
  })

  it('网络失败抛错，信息含路径与 errMsg', async () => {
    const fn = vi.fn((opts: any) => opts.fail({ errMsg: 'request:fail timeout' }))
    ;(global as any).wx.request = fn
    const err = await apiRequest('/network').catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toContain('/network')
    expect(err.message).toContain('request:fail timeout')
  })
})

describe('http-client 401 刷新与重放', () => {
  it('首次 401 调 session.refresh() 并带新 token 重放一次', async () => {
    const fn = mockRequest((opts) => {
      if (opts.header.Authorization === 'Bearer tok') return { statusCode: 401, data: { code: 401 } }
      return { data: { code: 0, ok: true } }
    })
    const refresh = vi.fn(async () => 'new-token')
    configure({ refresh })

    const res = await apiRequest('/protected')

    expect(res).toEqual({ code: 0, ok: true })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn.mock.calls[1][0].header.Authorization).toBe('Bearer new-token')
  })

  it('重放仍 401 时抛登录过期，且不再发第三次请求', async () => {
    const fn = mockRequest(() => ({ statusCode: 401, data: { code: 401 } }))
    const refresh = vi.fn(async () => 'new-token')
    configure({ refresh })

    await expect(apiRequest('/protected')).rejects.toThrow('登录已过期，请重新进入')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('refresh 返回 null 时抛登录过期，且不重放', async () => {
    const fn = mockRequest(() => ({ statusCode: 401, data: { code: 401 } }))
    const refresh = vi.fn(async () => null)
    configure({ refresh })

    await expect(apiRequest('/protected')).rejects.toThrow('登录已过期，请重新进入')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('refresh 抛错时抛登录过期', async () => {
    mockRequest(() => ({ statusCode: 401, data: { code: 401 } }))
    const refresh = vi.fn(async () => { throw new Error('wx.login failed') })
    configure({ refresh })

    await expect(apiRequest('/protected')).rejects.toThrow('登录已过期，请重新进入')
  })

  it('/auth/login 的 401 直接抛错，绝不触发 refresh', async () => {
    const fn = mockRequest(() => ({ statusCode: 401, data: { code: 401 } }))
    const refresh = vi.fn(async () => 'new-token')
    configure({ refresh })

    await expect(apiRequest('/auth/login', { method: 'POST', data: { code: 'c' } })).rejects.toThrow()
    expect(refresh).not.toHaveBeenCalled()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('10 个并发 401 只刷新一次，重放全部使用新 token', async () => {
    const seen: string[] = []
    const fn = mockRequest((opts) => {
      seen.push(opts.header.Authorization)
      if (opts.header.Authorization === 'Bearer tok') return { statusCode: 401, data: { code: 401 } }
      return { data: { code: 0 } }
    })
    const refresh = vi.fn(async () => 'new-token')
    configure({ refresh })

    const results = await Promise.all(Array.from({ length: 10 }, () => apiRequest('/protected')))

    expect(results.every((r: any) => r.code === 0)).toBe(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledTimes(20)
    expect(seen.filter((h) => h === 'Bearer new-token')).toHaveLength(10)
  })
})
