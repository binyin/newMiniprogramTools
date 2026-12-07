import { describe, it, expect, beforeEach, vi } from 'vitest'
import { EntitlementService } from '../services/entitlement.service'
import * as cloudRecovery from '../utils/cloud-recovery.js'

vi.mock('../utils/cloud-recovery.js', () => ({
  callWithRecovery: vi.fn()
}))

describe('EntitlementService membership cache', () => {
  let svc: EntitlementService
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

describe('EntitlementService checkQuota simplified', () => {
  let svc: EntitlementService
  beforeEach(() => {
    vi.clearAllMocks()
    svc = new EntitlementService()
  })

  it('checkQuota 成功后缓存简化字段', async () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    const fakeRes = {
      code: 0, allowed: true,
      membership_type: 1,
      expire_date: '2026-12-14T16:45:31.839Z',
      daily_quota: 999,
      remaining_quota: 998
    }
    vi.mocked(cloudRecovery.callWithRecovery).mockResolvedValue({ result: fakeRes } as any)
    await svc.checkQuota('openid_x', 't1')
    const m = svc.getMembership()
    expect(m).not.toBeNull()
    expect(m!.membershipType).toBe(1)
    expect(m!.expireDate).toBe('2026-12-14')
    expect(m!.dailyQuota).toBe(999)
    expect(m!.remainingQuota).toBe(998)
    expect((m as any).customRoleCount).toBeUndefined()
  })

  it('consumeQuota 成功后 cache.remainingQuota 更新为返回值', async () => {
    vi.mocked(cloudRecovery.callWithRecovery).mockResolvedValue({
      result: { code: 0, remaining_quota: 7 }
    } as any)
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ membershipType: 1, remainingQuota: 8 })
    ;(global as any).wx = { getStorageSync: () => 'openid_x' }
    await svc.consumeQuota('story_1', 'prompt')
    expect(svc.getMembership()?.remainingQuota).toBe(7)
    delete (global as any).wx
  })
})
