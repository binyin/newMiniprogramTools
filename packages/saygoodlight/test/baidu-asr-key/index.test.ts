import { describe, it, expect, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/baidu-asr-key/index.js'
import { getMock } from '../setup'

let collection: any

beforeEach(() => {
  collection = getMock().collection
  delete process.env.BAIDU_ASR_APPID
  delete process.env.BAIDU_ASR_API_KEY
  delete process.env.BAIDU_ASR_SECRET_KEY
})

describe('baidu-asr-key', () => {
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
    it('token 不存在时返回 -1', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ openid: 'oid', token: 'bad' }, {})
      expect(result.code).toBe(-1)
    })

    it('token 过期时返回 -1', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'other', is_active: true, expires: Date.now() - 1000 }]
      })
      const result = await mod.main({ openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('ASR 凭证配置', () => {
    it('凭证未配置时返回 -1', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const result = await mod.main({ openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('加密成功', () => {
    it('返回加密后的凭证', async () => {
      process.env.BAIDU_ASR_APPID = 'test-appid'
      process.env.BAIDU_ASR_API_KEY = 'test-api-key'
      process.env.BAIDU_ASR_SECRET_KEY = 'test-secret-key'
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const result = await mod.main({ openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(0)
      expect(result.encrypted).toBeDefined()
      expect(result.iv).toBeDefined()
      expect(result.appid).toBe('test-appid')
    })
  })

  describe('错误处理', () => {
    it('鉴权 DB 错误时抛出异常', async () => {
      collection.get = async () => { throw new Error('DB fail') }
      await expect(mod.main({ openid: 'oid', token: 'tok' }, {}))
        .rejects.toThrow('DB fail')
    })
  })
})
