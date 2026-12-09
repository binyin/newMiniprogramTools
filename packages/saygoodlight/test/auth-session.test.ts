/**
 * authSession 登录会话测试（Task 16 / R182）
 * - getToken：state → Storage → null
 * - ensureLogin：无 token 才 wx.login；登录成功落 Storage
 * - refresh 单飞：并发刷新只调一次 wx.login
 * - 10 个并发 401 只登录一次（与 http-client 的 401 去重协同）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// 显式走转译产物 .js，保证测试与运行时使用同一个模块单例（state / http-client / auth）
const { configureHttpClient, apiRequest } = require('../services/http-client.js')
const { authSession } = require('../runtime/auth.js')
const { state } = require('../runtime/state.js')

function clearToken(): void {
  state.authToken = null
}

function stubLogin(code: string | null = 'wx-code') {
  const login = vi.fn((opts: any) => {
    if (code == null) opts.fail?.({ errMsg: 'login:fail' })
    else opts.success({ code })
  })
  ;(global as any).wx.login = login
  return login
}

function stubAuthRequest(handler: (opts: any) => any) {
  const fn = vi.fn((opts: any) => {
    const res = handler(opts)
    opts.success({ statusCode: 200, header: {}, ...res })
  })
  ;(global as any).wx.request = fn
  return fn
}

beforeEach(() => {
  clearToken()
  configureHttpClient({ baseUrl: 'https://api.test', appId: 'wx-app', session: authSession })
})

describe('authSession.getToken', () => {
  it('Storage 有 token 时直接返回，不调 wx.login', () => {
    clearToken()
    ;(global as any).wx.setStorageSync('auth_token', 'stored-token')
    const login = stubLogin()

    expect(authSession.getToken()).toBe('stored-token')
    expect(login).not.toHaveBeenCalled()
  })

  it('state 与 Storage 都没有 token 时返回 null', () => {
    expect(authSession.getToken()).toBeNull()
  })
})

describe('authSession.ensureLogin', () => {
  it('无 token 时调 wx.login 一次，并写入 auth_token / openid / auth_data', async () => {
    const login = stubLogin()
    stubAuthRequest(() => ({ data: { code: 0, token: 'token-1', openid: 'openid-1' } }))

    const token = await authSession.ensureLogin()

    expect(token).toBe('token-1')
    expect(login).toHaveBeenCalledTimes(1)
    expect((global as any).wx.getStorageSync('auth_token')).toBe('token-1')
    expect((global as any).wx.getStorageSync('openid')).toBe('openid-1')
    expect((global as any).wx.getStorageSync('auth_data').token).toBe('token-1')
    expect(state.authToken).toBe('token-1')
  })

  it('已有 token 时不调 wx.login', async () => {
    ;(global as any).wx.setStorageSync('auth_token', 'existing')
    const login = stubLogin()

    await expect(authSession.ensureLogin()).resolves.toBe('existing')
    expect(login).not.toHaveBeenCalled()
  })

  it('登录失败（code !== 0）抛 Error(error)', async () => {
    stubLogin()
    stubAuthRequest(() => ({ data: { code: -1, error: 'invalid code' } }))

    await expect(authSession.ensureLogin()).rejects.toThrow('invalid code')
  })

  it('wx.login 缺失 code 时抛错', async () => {
    stubLogin(null)
    await expect(authSession.ensureLogin()).rejects.toThrow()
  })

  it('登录响应保留既有 custom_role_limit', async () => {
    ;(global as any).wx.setStorageSync('auth_data', { custom_role_limit: 7 })
    stubLogin()
    stubAuthRequest(() => ({ data: { code: 0, token: 'token-2', openid: 'openid-2' } }))

    await authSession.ensureLogin()

    expect((global as any).wx.getStorageSync('auth_data').custom_role_limit).toBe(7)
  })

  it('10 个并发 refresh 只调一次 wx.login（单飞）', async () => {
    const login = stubLogin()
    stubAuthRequest(() => ({ data: { code: 0, token: 'token-3', openid: 'openid-3' } }))

    const tokens = await Promise.all(Array.from({ length: 10 }, () => authSession.refresh()))

    expect(tokens.every((t) => t === 'token-3')).toBe(true)
    expect(login).toHaveBeenCalledTimes(1)
  })
})

describe('authSession 与 http-client 协同', () => {
  it('10 个并发请求 401 只触发一次 wx.login', async () => {
    state.authToken = 'old-token'
    const login = stubLogin()
    const request = stubAuthRequest((opts) => {
      if (opts.url.endsWith('/auth/login')) {
        return { data: { code: 0, token: 'new-token', openid: 'openid-9' } }
      }
      if (opts.header.Authorization === 'Bearer old-token') return { statusCode: 401, data: { code: 401 } }
      return { data: { code: 0, ok: true } }
    })

    const results = await Promise.all(
      Array.from({ length: 10 }, () => apiRequest('/users/me'))
    )

    expect(results.every((r: any) => r.code === 0)).toBe(true)
    expect(login).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(21)
    expect(state.authToken).toBe('new-token')
  })
})
