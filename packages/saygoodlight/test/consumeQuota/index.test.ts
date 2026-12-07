import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/consumeQuota/index.js'
import { getMock } from '../setup'

let collection: any
let cloud: any
let getCallIdx: number

function setupCollectionWhere() {
  collection.where = vi.fn(function (this: any, cond: any) {
    this._lastWhere = cond
    return this
  })
}

function mockCollectionGet(responses: Array<() => any>) {
  getCallIdx = 0
  collection.get = vi.fn(async function (this: any) {
    const cond = this._lastWhere || {}
    if (cond.key === 'default_daily_quota') return { data: [{ value: 5 }] }
    if (cond.key === 'member_daily_quota') return { data: [{ value: 999 }] }
    const fn = responses[getCallIdx]
    getCallIdx++
    return fn ? fn() : { data: [] }
  })
}

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  cloud = mock.cloud
  setupCollectionWhere()
  mockCollectionGet([])
  collection.update = vi.fn(async () => ({}))
  collection.add = vi.fn(async () => ({ _id: 'new' }))
})

describe('consumeQuota simplified', () => {
  it('缺少 openid 时返回 -1', async () => {
    const result: any = await mod.main({ token: 't' }, {})
    expect(result.code).toBe(-1)
  })

  it('缺少 token 时返回 -1', async () => {
    const result: any = await mod.main({ openid: 'o' }, {})
    expect(result.code).toBe(-1)
  })

  it('token 无效时返回 -2', async () => {
    mockCollectionGet([() => ({ data: [] })])
    const result: any = await mod.main({ openid: 'o', token: 'bad' }, {})
    expect(result.code).toBe(-2)
  })

  it('游客首次扣减：daily_quota 5 -> 4', async () => {
    const today = new Date().toISOString().slice(0, 10)
    mockCollectionGet([
      () => ({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }),
      () => ({ data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 5, daily_quota_date: today }] }),
      () => ({ data: [{ _id: 'd1', story_count: 1 }] })
    ])
    const result: any = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(4)
    expect(collection.update).toHaveBeenCalledTimes(2)
    expect(collection.update.mock.calls[0][0].data.daily_quota).toEqual({ _inc: -1 })
  })

  it('游客额度为 0 时 remaining=0', async () => {
    const today = new Date().toISOString().slice(0, 10)
    mockCollectionGet([
      () => ({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }),
      () => ({ data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: today }] }),
      () => ({ data: [{ _id: 'd1', story_count: 5 }] })
    ])
    const result: any = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(0)
    expect(collection.update).not.toHaveBeenCalled()
  })

  it('会员扣减：daily_quota 999 -> 998', async () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const today = new Date().toISOString().slice(0, 10)
    mockCollectionGet([
      () => ({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }),
      () => ({ data: [{ _id: 'u1', _openid: 'o', membership_type: 1, membership_expire_date: future, daily_quota: 999, daily_quota_date: today }] }),
      () => ({ data: [{ _id: 'd1', story_count: 1 }] })
    ])
    const result: any = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(998)
    expect(result.membership_type).toBe(1)
  })

  it('跨天自动重置 daily_quota 后再扣减', async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
    const today = new Date().toISOString().slice(0, 10)
    mockCollectionGet([
      () => ({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }),
      () => ({ data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: yesterday }] }),
      () => ({ data: [{ _id: 'd1', story_count: 1 }] })
    ])
    const result: any = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(4)
    expect(collection.update).toHaveBeenCalledTimes(2)
    const resetData = collection.update.mock.calls[0][0].data
    expect(resetData.daily_quota).toEqual(4)
    expect(resetData.daily_quota_date).toBe(today)
  })
})
