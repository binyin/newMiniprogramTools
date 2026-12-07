import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/get-api-key/index.js'
import { getMock } from '../setup'

let collection: any

beforeEach(() => {
  collection = getMock().collection
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.SILICON_FLOW_API_KEY
})

describe('get-api-key', () => {
  describe('参数校验', () => {
    it('缺少 openid 时返回 -1', async () => {
      const result = await mod.main({ token: 'tok' }, {})
      expect(result.code).toBe(-1)
    })

    it('缺少 token 时返回 -1', async () => {
      const result = await mod.main({ openid: 'oid' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('token 校验', () => {
    it('token 无效时返回 -1', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ openid: 'oid', token: 'bad' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('provider 校验', () => {
    it('不支持的 provider 时返回 -1', async () => {
      collection.get = async () => ({ data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] })
      const result = await mod.main({ openid: 'oid', token: 'good', provider: 'unknown' }, {})
      expect(result.code).toBe(-1)
    })

    it('provider 未配置时返回 -1', async () => {
      collection.get = async () => ({ data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] })
      const result = await mod.main({ openid: 'oid', token: 'good', provider: 'deepseek' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('加密成功', () => {
    it('返回加密后的 API key', async () => {
      process.env.DEEPSEEK_API_KEY = 'sk-test-key-1234567890'
      collection.get = async () => ({ data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] })
      const result = await mod.main({ openid: 'oid', token: 'good', provider: 'deepseek' }, {})
      expect(result.code).toBe(0)
      expect(result.encryptedKey).toBeDefined()
      expect(result.iv).toBeDefined()
      expect(result.keyPrefix).toBe('sk-tes')
    })

    it('默认 provider 为 siliconflow', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sf-test-key-123'
      collection.get = async () => ({ data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] })
      const result = await mod.main({ openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(0)
      expect(result.keyPrefix).toBe('sf-tes')
    })
  })

  describe('错误处理', () => {
    it('DB 错误时抛出', async () => {
      process.env.DEEPSEEK_API_KEY = 'test-key'
      collection.get = async () => { throw new Error('DB fail') }
      await expect(mod.main({ openid: 'oid', token: 'tok', provider: 'deepseek' }, {}))
        .rejects.toThrow('DB fail')
    })
  })
})
