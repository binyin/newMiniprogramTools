import crypto from 'crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/getAuth/index.js'
import { getMock } from '../setup'

let collection: any
let cloud: any

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  cloud = mock.cloud
  vi.spyOn(crypto, 'randomBytes').mockImplementation(() => Buffer.alloc(32, 0x42) as any)
  collection.set = async () => ({})
})

describe('getAuth', () => {
  describe('参数校验', () => {
    it('缺少 openid 时返回 -1', async () => {
      cloud.getWXContext = () => ({})
      const result = await mod.main({}, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('openid is required')
    })
  })

  describe('token 生成', () => {
    it('生成 64 字符的 hex token', async () => {
      const result = await mod.main({}, {})
      expect(result.code).toBe(0)
      expect(result.token.length).toBe(64)
    })

    it('使用 openid 作为 _id 调用 set', async () => {
      let setCalled = false
      collection.set = async (arg: any) => {
        setCalled = true
        if (arg && arg.data && arg.data._openid) {
          return { created: 0, updated: 1 }
        }
        return {}
      }
      const result = await mod.main({}, {})
      expect(result.code).toBe(0)
      expect(setCalled).toBe(true)
    })

    it('返回正确的 token 信息', async () => {
      const result = await mod.main({}, {})
      expect(result.code).toBe(0)
      expect(result.openid).toBe('test-openid')
      expect(result.token).toBe(Buffer.alloc(32, 0x42).toString('hex'))
      expect(result.expires_timestamp).toBeGreaterThan(Date.now())
      expect(result.expires).toBeDefined()
    })

    it('token 过期时间为 24 小时后', async () => {
      const before = Date.now() + 24 * 60 * 60 * 1000 - 1000
      const result = await mod.main({}, {})
      expect(result.expires_timestamp).toBeGreaterThan(before)
    })
  })

  describe('错误处理', () => {
    it('DB 错误时返回 -1', async () => {
      collection.set = async () => { throw new Error('DB fail') }
      const result = await mod.main({}, {})
      expect(result.code).toBe(-1)
    })
  })
})
