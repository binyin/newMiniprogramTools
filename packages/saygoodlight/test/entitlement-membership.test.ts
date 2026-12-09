/**
 * EntitlementService 测试（Task 17 / R192）
 * - checkQuota  → GET /api/v1/users/me
 * - consumeQuota → POST /api/v1/quota/consume
 * - membership 字段映射保持
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const { configureHttpClient } = require('../services/http-client.js')
const { EntitlementService } = require('../services/entitlement.service.js')
const { state } = require('../runtime/state.js')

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

describe('EntitlementService membership cache', () => {
  let svc: any
  beforeEach(() => { svc = new EntitlementService() })

  it('init 首次调用 membership 为 null', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    expect(svc.getMembership()).toBeNull()
  })

  it('init 二次调用保留旧 membership', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ membershipType: 1, remainingQuota: 5 })
    svc.init({ token: 't2', expires_timestamp: 8888 })
    expect(svc.getMembership()?.membershipType).toBe(1)
    expect(svc.getMembership()?.remainingQuota).toBe(5)
  })

  it('updateRemainingQuota 更新 remainingQuota 字段', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ membershipType: 1, remainingQuota: 10 })
    svc.updateRemainingQuota(9)
    expect(svc.getMembership()?.remainingQuota).toBe(9)
  })

  it('updateRemainingQuota 在 membership 为 null 时不报错', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    expect(() => svc.updateRemainingQuota(9)).not.toThrow()
    expect(svc.getMembership()).toBeNull()
  })
})

describe('EntitlementService checkQuota（HTTP /users/me）', () => {
  it('成功后缓存简化字段，字段映射不变', async () => {
    const request = mockRequest(() => ({
      data: {
        code: 0, allowed: true,
        membership_type: 1,
        expire_date: '2026-12-14T16:45:31.839Z',
        daily_quota: 999,
        remaining_quota: 998
      }
    }))
    const svc: any = new EntitlementService()
    svc.init({ token: 't1', expires_timestamp: 9999 })

    const result = await svc.checkQuota('openid_x', 't1')

    expect(result).toEqual({ allowed: true, reason: undefined })
    const m = svc.getMembership()
    expect(m!.membershipType).toBe(1)
    expect(m!.expireDate).toBe('2026-12-14')
    expect(m!.dailyQuota).toBe(999)
    expect(m!.remainingQuota).toBe(998)
    expect((m as any).customRoleCount).toBeUndefined()
    const opts = request.mock.calls[0][0]
    expect(opts.method).toBe('GET')
    expect(opts.url).toBe('https://api.test/api/v1/users/me')
    expect(opts.data).toBeUndefined()
  })
})

describe('EntitlementService consumeQuota（HTTP /quota/consume）', () => {
  it('POST /quota/consume，成功后 cache.remainingQuota 更新', async () => {
    const request = mockRequest(() => ({
      data: { code: 0, remaining_quota: 7, membership_type: 1, daily_quota: 10 }
    }))
    const svc: any = new EntitlementService()
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ membershipType: 1, remainingQuota: 8 })

    const result = await svc.consumeQuota('story_1', 'prompt')

    expect(result).toEqual({ remaining: 7, success: true })
    expect(svc.getMembership()?.remainingQuota).toBe(7)
    const opts = request.mock.calls[0][0]
    expect(opts.method).toBe('POST')
    expect(opts.url).toBe('https://api.test/api/v1/quota/consume')
    expect(opts.data).toEqual({ storyId: 'story_1', prompt: 'prompt' })
  })
})
