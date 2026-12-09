/**
 * api-key 客户端测试（Task 17 / R187）
 * - 走 HTTP：POST /api/v1/keys/llm，body {provider}
 * - 仍用真实 utils/crypto.js 做 AES-256-CBC 解密
 * - 失败文案读新协议的 result.error
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

// 显式走转译产物 .js，保证与运行时同一个模块单例
const { configureHttpClient } = require('../services/http-client.js')
const { fetchApiKey } = require('../services/api-key.js')
const { aes256CbcEncrypt } = require('../utils/crypto.js')
const { state } = require('../runtime/state.js')

const IV = '00112233445566778899aabbccddeeff'
const PLAIN_KEY = 'sk-siliconflow-plain-key'

function mockRequest(responder: (opts: any) => any) {
  const fn = vi.fn((opts: any) => {
    opts.success({ statusCode: 200, header: {}, ...responder(opts) })
  })
  ;(global as any).wx.request = fn
  return fn
}

beforeEach(() => {
  state.authToken = 'tok'
  configureHttpClient({
    baseUrl: 'https://api.test',
    appId: 'wx-app',
    session: { getToken: () => state.authToken, refresh: async () => state.authToken }
  })
})

describe('fetchApiKey（HTTP + AES 解密）', () => {
  it('POST /api/v1/keys/llm，body 只含 provider，返回解密后的明文', async () => {
    const encrypted = aes256CbcEncrypt(PLAIN_KEY, undefined, IV)
    const request = mockRequest(() => ({
      data: { code: 0, encryptedKey: encrypted.encryptedHex, iv: IV, keyPrefix: 'sk-' }
    }))

    const key = await fetchApiKey('siliconflow')

    expect(key).toBe(PLAIN_KEY)
    const opts = request.mock.calls[0][0]
    expect(opts.url).toBe('https://api.test/api/v1/keys/llm')
    expect(opts.method).toBe('POST')
    expect(opts.data).toEqual({ provider: 'siliconflow' })
  })

  it('业务失败时读 result.error 并返回 null', async () => {
    mockRequest(() => ({ data: { code: -1, error: 'provider not supported' } }))
    await expect(fetchApiKey('unknown')).resolves.toBeNull()
  })

  it('无 token 时不发请求，直接返回 null', async () => {
    state.authToken = null
    const request = mockRequest(() => ({ data: { code: 0 } }))
    await expect(fetchApiKey('siliconflow')).resolves.toBeNull()
    expect(request).not.toHaveBeenCalled()
  })
})
