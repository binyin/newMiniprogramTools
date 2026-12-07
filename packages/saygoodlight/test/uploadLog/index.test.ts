import { describe, it, expect, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/uploadLog/index.js'
import { getMock } from '../setup'

let collection: any

beforeEach(() => {
  collection = getMock().collection
})

describe('uploadLog', () => {
  describe('token 鉴权', () => {
    it('token 无效时返回 -1', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ token: 'bad', logs: [] }, {})
      expect(result.code).toBe(-1)
    })

    it('token 有效时通过', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const entry = { level: 'INFO', module: 'test', action: 'test', timestamp: new Date().toISOString() }
      const result = await mod.main({ token: 'good', logs: [entry] }, {})
      expect(result.code).toBe(0)
    })
  })

  describe('日志条目校验', () => {
    it('缺失必填字段时跳过该条目', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const result = await mod.main({ token: 'good', logs: [{ level: 'INFO' }] }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('no valid log entries')
    })

    it('level 无效时跳过', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const entry = { level: 'INVALID', module: 'test', action: 'test', timestamp: new Date().toISOString() }
      const result = await mod.main({ token: 'good', logs: [entry] }, {})
      expect(result.code).toBe(-1)
    })

    it('entry 不是对象时跳过', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const result = await mod.main({ token: 'good', logs: [null] }, {})
      expect(result.code).toBe(-1)
    })

    it('有效条目被写入 DB', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const entry = { level: 'WARN', module: 'test', action: 'warning', context: { key: 'val' }, timestamp: new Date().toISOString() }
      const result = await mod.main({ token: 'good', logs: [entry] }, {})
      expect(result.code).toBe(0)
      expect(result.count).toBe(1)
    })
  })

  describe('无 token', () => {
    it('无 token 时可写入', async () => {
      const entry = { level: 'DEBUG', module: 'test', action: 'debug', timestamp: new Date().toISOString() }
      const result = await mod.main({ logs: [entry] }, {})
      expect(result.code).toBe(0)
      expect(result.count).toBe(1)
    })
  })

  describe('批量写入', () => {
    it('多条日志被逐条写入', async () => {
      collection.get = async () => ({
        data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }]
      })
      const t = new Date().toISOString()
      const entries = [
        { level: 'INFO', module: 'a', action: 'x', timestamp: t },
        { level: 'ERROR', module: 'b', action: 'y', timestamp: t }
      ]
      const result = await mod.main({ token: 'good', logs: entries }, {})
      expect(result.code).toBe(0)
      expect(result.count).toBe(2)
    })
  })

  describe('错误处理', () => {
    it('DB 写入错误时返回 -1', async () => {
      collection.get = async () => { throw new Error('DB fail') }
      const entry = { level: 'INFO', module: 'a', action: 'x', timestamp: new Date().toISOString() }
      const result = await mod.main({ token: 'good', logs: [entry] }, {})
      expect(result.code).toBe(-1)
    })
  })
})
