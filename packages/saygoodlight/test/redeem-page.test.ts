/**
 * R199 / Task 18：首页兑换流程改走 HTTP，字段读扁平响应
 *
 * 锁死两处旧缺陷：
 *   - 到期日读 res.expire_date（不是 res.expireTime）
 *   - 会员类型读 res.membership_type（不是 res.active_membership_level）
 *
 * 测试走转译产物 .js，与小程序运行时使用同一份模块。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setupWxMock, teardownWxMock } from './wx-mock'

const EXPIRE_ISO = '2027-01-01T00:00:00.000Z'
const VALID_CODE = 'A1ABCDEF1234'

let apiRequest: any
let IndexLogic: any
let state: any
let toastSpy: any

function makePage() {
  return {
    data: { redeemCode: VALID_CODE },
    setData: vi.fn()
  }
}

beforeEach(() => {
  setupWxMock()
  toastSpy = vi.spyOn((global as any).wx, 'showToast')
  const httpClient = require('../services/http-client.js')
  apiRequest = vi.fn()
  httpClient.apiRequest = apiRequest
  state = require('../runtime/state.js').state
  IndexLogic = require('../pages/index/index.logic.js').IndexLogic
})

afterEach(() => {
  teardownWxMock()
  vi.restoreAllMocks()
})

describe('IndexLogic.onRedeemCode（HTTP）', () => {
  it('成功时调用 /redeem 并用 expire_date 驱动 entitlement', async () => {
    apiRequest.mockResolvedValue({
      code: 0,
      message: '兑换成功',
      membership_type: 1,
      expire_date: EXPIRE_ISO
    })
    const setMembership = vi.fn()
    state.entitlement = { setMembership }
    const page = makePage()

    await IndexLogic.onRedeemCode(page)

    expect(apiRequest).toHaveBeenCalledWith('/redeem', { method: 'POST', data: { code: VALID_CODE } })
    expect(setMembership).toHaveBeenCalledTimes(1)
    expect(setMembership.mock.calls[0][0]).toMatchObject({
      membershipType: 1,
      level: 'standard',
      expireDate: '2027-01-01'
    })
    expect(page.setData.mock.calls.some((c: any[]) => c[0].expireTime === '2027-01-01')).toBe(true)
    expect(page.setData.mock.calls.some((c: any[]) => c[0].membershipText === '会员(有效期至2027-01-01)')).toBe(true)
    expect(toastSpy).toHaveBeenCalled()
  })

  it('响应缺少 expireTime/active_membership_level 也不影响成功（锁死旧字段）', async () => {
    apiRequest.mockResolvedValue({ code: 0, expire_date: EXPIRE_ISO })
    const setMembership = vi.fn()
    state.entitlement = { setMembership }
    const page = makePage()

    await IndexLogic.onRedeemCode(page)

    const payload = setMembership.mock.calls[0][0]
    expect(payload.expireDate).toBe('2027-01-01')
    expect(payload.membershipType).toBe(1)
    expect(payload.level).toBe('standard')
  })

  it('业务失败时用 res.error 提示', async () => {
    apiRequest.mockResolvedValue({ code: -1, error: '兑换码已被使用' })
    state.entitlement = { setMembership: vi.fn() }
    const page = makePage()

    await IndexLogic.onRedeemCode(page)

    expect(page.setData.mock.calls.some((c: any[]) => c[0].statusText === '兑换码已被使用')).toBe(true)
    expect(state.entitlement.setMembership).not.toHaveBeenCalled()
  })

  it('限流 429 先走 handleRateLimit，不进入成功分支', async () => {
    apiRequest.mockResolvedValue({ code: 429, error: '请求过于频繁', retry_after: 15 })
    const setMembership = vi.fn()
    state.entitlement = { setMembership }
    const page = makePage()

    await IndexLogic.onRedeemCode(page)

    expect(setMembership).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: '操作太频繁，请15秒后再试' }))
  })

  it('网络异常时提示 networkError', async () => {
    apiRequest.mockRejectedValue(new Error('network down'))
    const page = makePage()

    await IndexLogic.onRedeemCode(page)

    expect(page.setData.mock.calls.some((c: any[]) => c[0].statusText === '网络错误')).toBe(true)
  })

  it('兑换码长度非法时不发请求', async () => {
    const page = { data: { redeemCode: 'SHORT' }, setData: vi.fn() }

    await IndexLogic.onRedeemCode(page)

    expect(apiRequest).not.toHaveBeenCalled()
  })
})
