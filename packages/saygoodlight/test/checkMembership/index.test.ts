import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/checkMembership/index.js'
import { getMock } from '../setup'

let collection: any

function setupCollectionWhere() {
  collection.where = vi.fn(function (this: any, cond: any) {
    this._lastWhere = cond
    return this
  })
}

function mockCollectionGet(responses: Array<() => any>) {
  let idx = 0
  collection.get = vi.fn(async function (this: any) {
    const cond = this._lastWhere
    if (cond && cond.key === 'default_daily_quota') return { data: [{ value: 5 }] }
    if (cond && cond.key === 'member_daily_quota') return { data: [{ value: 999 }] }
    const fn = responses[idx]
    idx++
    return fn ? fn() : { data: [] }
  })
}

function mockAuthAndUser(userResponse: () => any) {
  mockCollectionGet([
    () => ({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }),
    userResponse
  ])
}

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  setupCollectionWhere()
  mockCollectionGet([])
  collection.add = async () => ({ _id: 'new-user-id' })
})

describe('checkMembership simplified', () => {
  it('缺少 openid 时返回 -1', async () => {
    const result = await mod.main({}, {})
    expect(result.code).toBe(-1)
  })

  it('token 无效时返回 -2', async () => {
    mockCollectionGet([() => ({ data: [] })])
    const result = await mod.main({ openid: 'o', token: 'bad' }, {})
    expect(result.code).toBe(-2)
  })

  it('新用户创建默认记录并返回游客额度', async () => {
    mockAuthAndUser(() => ({ data: [] }))
    const result = await mod.main({ openid: 'new-user', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.allowed).toBe(true)
    expect(result.membership_type).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
  })

  it('游客返回 default_daily_quota', async () => {
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: null,
        daily_quota: 5,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
  })

  it('会员返回 member_daily_quota', async () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 1,
        membership_expire_date: future,
        daily_quota: 999,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(1)
    expect(result.daily_quota).toBe(999)
    expect(result.remaining_quota).toBe(999)
  })

  it('额度耗尽时 allowed=false', async () => {
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: null,
        daily_quota: 0,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.allowed).toBe(false)
    expect(result.remaining_quota).toBe(0)
    expect(result.reason).toBe('今日额度已用完')
  })

  it('跨天自动重置 daily_quota', async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: null,
        daily_quota: 0,
        daily_quota_date: yesterday
      }]
    }))
    collection.update = vi.fn(async () => ({}))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
    expect(collection.update).toHaveBeenCalled()
  })

  it('老用户：standard_membership 仍有效时识别为会员', async () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const past = new Date(Date.now() - 86400000).toISOString()
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: past,
        standard_membership: { expire_date: future, is_active: true },
        max_membership: { expire_date: null, is_active: false },
        daily_quota: 999,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(1)
    expect(result.expire_date).toBe(future)
    expect(result.daily_quota).toBe(999)
  })

  it('老用户：max_membership 仍有效时识别为会员', async () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: null,
        standard_membership: { expire_date: null, is_active: false },
        max_membership: { expire_date: future, is_active: true },
        daily_quota: 999,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(1)
    expect(result.expire_date).toBe(future)
  })

  it('老用户：所有字段都过期则识别为游客', async () => {
    const past = new Date(Date.now() - 86400000).toISOString()
    mockAuthAndUser(() => ({
      data: [{
        _openid: 'o',
        membership_type: 0,
        membership_expire_date: past,
        standard_membership: { expire_date: past, is_active: true },
        max_membership: { expire_date: null, is_active: false },
        daily_quota: 5,
        daily_quota_date: new Date().toISOString().slice(0, 10)
      }]
    }))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(0)
    expect(result.expire_date).toBe(null)
  })
})
