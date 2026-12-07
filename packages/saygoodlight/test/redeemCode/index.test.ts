import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/redeemCode/index.js'
import { getMock } from '../setup'

let collection: any
let db: any

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  db = mock.db
})

function makeValidCode(prefix = 'A1'): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let payload = ''
  for (let i = 0; i < 8; i++) payload += chars[Math.floor(Math.random() * chars.length)]
  const code = prefix + payload
  let sum = 0
  for (let i = 0; i < code.length; i++) sum += code.charCodeAt(i)
  const check = String(sum % 100).padStart(2, '0')
  return code + check
}

describe('redeemCode', () => {
  describe('参数校验', () => {
    it('缺少 code 时返回 -1', async () => {
      const result = await mod.main({ openid: 'oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('缺少 openid 时返回 -1', async () => {
      const result = await mod.main({ code: 'ABC', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('缺少 token 时返回 -1', async () => {
      const result = await mod.main({ code: 'ABC', openid: 'oid' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('校验位验证', () => {
    it('无效校验位时返回 -1', async () => {
      const result = await mod.main({ code: 'A1ABCDEF1234', openid: 'oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('长度不足 12 时返回 -1', async () => {
      const result = await mod.main({ code: 'SHORT', openid: 'oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('IP/OpenID 内层限流', () => {
    it('IP 限流锁定时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 2) return { data: [{ identifier: '10.0.0.1', type: 'ip', attempts: 5, locked_until: new Date(Date.now() + 300000) }] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('OpenID 限流锁定时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 2) return { data: [] }
        if (callIdx === 3) return { data: [{ identifier: 'test-oid', type: 'openid', attempts: 3, locked_until: new Date(Date.now() + 300000) }] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('码状态检查', () => {
    it('码不存在时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 3) return { data: [] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('码已被使用 (status=1) 时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 3) return { data: [{ code: validCode, status: 1, type: 'MONTH', expired_at: new Date(Date.now() + 86400000).toISOString(), redeemed_openid: 'other' }] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('码已被自己兑换过时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 3) return { data: [{ code: validCode, status: 1, type: 'MONTH', expired_at: new Date(Date.now() + 86400000).toISOString(), redeemed_openid: 'test-openid' }] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-openid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })

    it('码已过期时返回 -1', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 3) return { data: [{ code: validCode, status: 0, type: 'MONTH', expired_at: new Date(Date.now() - 86400000).toISOString() }] }
        return { data: [] }
      })
      const result = await mod.main({ code: validCode, openid: 'test-oid', token: 't' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('新用户兑换', () => {
    it('新用户成功兑换并创建 user 记录', async () => {
      const validCode = makeValidCode()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 2) return { data: [] }
        if (callIdx === 3) return { data: [] }
        if (callIdx === 4) return { data: [{ code: validCode, status: 0, type: 'MONTH', expired_at: new Date(Date.now() + 86400000).toISOString() }] }
        if (callIdx === 5) return { data: [] }
        if (callIdx === 6) return { data: [] }
        return { data: [] }
      })
      collection.add = vi.fn(async () => ({ _id: 'new' }))
      collection.update = vi.fn(async () => ({}))
      const result = await mod.main({ code: validCode, openid: 'new-user', token: 't' }, {})
      expect(result.code).toBe(0)
      expect(result.membership_type).toBe(1)
      expect(result.expire_date).toBeTruthy()
    })
  })

  describe('老用户兑换', () => {
    it('老用户续期会员', async () => {
      const validCode = makeValidCode()
      const futureExpire = new Date(Date.now() + 30 * 86400000).toISOString()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 2) return { data: [] }
        if (callIdx === 3) return { data: [] }
        if (callIdx === 4) return { data: [{ code: validCode, status: 0, type: 'QUARTER', expired_at: new Date(Date.now() + 86400000).toISOString() }] }
        if (callIdx === 5) return { data: [{ _openid: 'existing-user', membership_type: 1, membership_expire_date: futureExpire }] }
        if (callIdx === 6) return { data: [] }
        return { data: [] }
      })
      collection.update = vi.fn(async () => ({}))
      const result = await mod.main({ code: validCode, openid: 'existing-user', token: 't' }, {})
      expect(result.code).toBe(0)
      expect(result.membership_type).toBe(1)
    })

    it('非会员用户重新计算有效期', async () => {
      const validCode = makeValidCode()
      const pastExpire = new Date(Date.now() - 86400000).toISOString()
      let callIdx = 0
      collection.get = vi.fn(async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
        if (callIdx === 2) return { data: [] }
        if (callIdx === 3) return { data: [] }
        if (callIdx === 4) return { data: [{ code: validCode, status: 0, type: 'YEAR', expired_at: new Date(Date.now() + 86400000).toISOString() }] }
        if (callIdx === 5) return { data: [{ _openid: 'lapsed-user', membership_type: 0, membership_expire_date: pastExpire }] }
        if (callIdx === 6) return { data: [] }
        return { data: [] }
      })
      collection.update = vi.fn(async () => ({}))
      const result = await mod.main({ code: validCode, openid: 'lapsed-user', token: 't' }, {})
      expect(result.code).toBe(0)
    })
  })

  describe('错误处理', () => {
    it('代码级异常时 token 验证失败返回 -2', async () => {
      collection.get = vi.fn(async () => { throw new Error('Unexpected error') })
      const result = await mod.main({ code: makeValidCode(), openid: 'oid', token: 't' }, {})
      expect(result.code).toBe(-2)
    })
  })
})
