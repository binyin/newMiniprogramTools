import { describe, it, expect } from 'vitest'
import { getEffectiveMembership } from '../services/membership.service'

describe('getEffectiveMembership', () => {
  it('新结构：会员未过期返回 isMember=true', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 1,
      membership_expire_date: future
    })
    expect(result.isMember).toBe(true)
    expect(result.expireDate).toEqual(new Date(future))
  })

  it('新结构：会员已过期返回 isMember=false', () => {
    const past = new Date(Date.now() - 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 1,
      membership_expire_date: past
    })
    expect(result.isMember).toBe(false)
    expect(result.expireDate).toBeNull()
  })

  it('游客返回 isMember=false', () => {
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null
    })
    expect(result.isMember).toBe(false)
    expect(result.expireDate).toBeNull()
  })

  it('兼容旧双会员：standard 有效视为会员', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null,
      standard_membership: { expire_date: future, is_active: true }
    })
    expect(result.isMember).toBe(true)
  })

  it('兼容旧双会员：max 有效视为会员', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null,
      max_membership: { expire_date: future, is_active: true }
    })
    expect(result.isMember).toBe(true)
  })
})
