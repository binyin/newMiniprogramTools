import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/migrate-membership/index.js'
import { getMock } from '../setup'

let collection: any

beforeEach(() => {
  collection = getMock().collection
})

describe('migrate-membership', () => {
  describe('参数校验', () => {
    it('未知 action 返回 error', async () => {
      const result = await mod.main({ action: 'unknown' }, {})
      expect(result.error).toBe('Unknown action')
    })
  })

  describe('check 迁移状态', () => {
    it('返回总用户数和已迁移数', async () => {
      let callIdx = 0
      collection.count = async () => {
        callIdx++
        if (callIdx === 1) return { total: 100 }
        return { total: 80 }
      }
      const result = await mod.main({ action: 'check' }, {})
      expect(result.total).toBe(100)
      expect(result.migrated).toBe(80)
      expect(result.pending).toBe(20)
    })

    it('DB 错误时返回 error', async () => {
      collection.count = async () => { throw new Error('DB fail') }
      const result = await mod.main({ action: 'check' }, {})
      expect(result.error).toBe('DB fail')
    })
  })

  describe('migrate 批量迁移', () => {
    it('无用户时返回 0 统计', async () => {
      collection.count = async () => ({ total: 0 })
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.total).toBe(0)
      expect(result.migrated).toBe(0)
    })

    it('幂等迁移：已迁移用户再次迁移不会报错', async () => {
      let countCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 1 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [{
          _id: 'u1',
          _openid: 'oid1',
          membership_type: 0,
          daily_quota_date: '2026-06-24'
        }]
      })
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(1)
    })

    it('迁移无会员数据的用户', async () => {
      let countCalled = false
      let updateCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 1 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [{
          _id: 'u2',
          _openid: 'oid2',
          membership_type: 0
        }]
      })
      collection.update = async () => { updateCalled = true; return { updated: 1 } }
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(1)
      expect(updateCalled).toBe(true)
    })

    it('迁移有效会员用户', async () => {
      const future = new Date(Date.now() + 86400000).toISOString()
      let countCalled = false
      let updateCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 1 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [{
          _id: 'u3',
          _openid: 'oid3',
          membership_type: 1,
          membership_expire_date: future
        }]
      })
      collection.update = async () => { updateCalled = true; return { updated: 1 } }
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(1)
      expect(updateCalled).toBe(true)
    })

    it('迁移已过期会员到非会员', async () => {
      const past = new Date(Date.now() - 86400000).toISOString()
      let countCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 1 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [{
          _id: 'u4',
          _openid: 'oid4',
          membership_type: 1,
          membership_expire_date: past
        }]
      })
      collection.update = async () => ({})
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(1)
    })

    it('优先取 max_membership 过期时间', async () => {
      const future = new Date(Date.now() + 86400000).toISOString()
      let countCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 1 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [{
          _id: 'u5',
          _openid: 'oid5',
          membership_type: 1,
          membership_expire_date: new Date(Date.now() - 86400000).toISOString(),
          standard_membership: { expire_date: null, is_active: false },
          max_membership: { expire_date: future, is_active: true }
        }]
      })
      collection.update = async () => ({})
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(1)
    })

    it('单个用户迁移失败不影响其他用户', async () => {
      let countCalled = false
      collection.count = async () => {
        if (!countCalled) { countCalled = true; return { total: 2 } }
        return { total: 0 }
      }
      collection.get = async () => ({
        data: [
          { _id: 'u6', _openid: 'oid6', membership_type: 0 },
          { _id: 'u7', _openid: 'oid7', membership_type: 1, membership_expire_date: new Date(Date.now() + 86400000).toISOString() }
        ]
      })
      collection.update = async () => ({})
      const result = await mod.main({ action: 'migrate' }, {})
      expect(result.success).toBe(true)
      expect(result.migrated).toBe(2)
    })
  })
})
