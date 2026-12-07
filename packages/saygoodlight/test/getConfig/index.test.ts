import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/getConfig/index.js'
import { getMock } from '../setup'

let collection: any

beforeEach(() => {
  collection = getMock().collection
})

describe('getConfig', () => {
  describe('单 key 查询', () => {
    it('key 存在时返回 DB 值', async () => {
      collection.get = async () => ({ data: [{ key: 'token_expire_hours', value: 48 }] })
      const result = await mod.main({ key: 'token_expire_hours' }, {})
      expect(result.code).toBe(0)
      expect(result.config).toBe(48)
    })

    it('key 不存在时返回默认值', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ key: 'token_expire_hours' }, {})
      expect(result.code).toBe(0)
      expect(result.config).toBe(24)
    })

    it('未知 key 时返回 null', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ key: 'unknown_key' }, {})
      expect(result.code).toBe(0)
      expect(result.config).toBeNull()
    })
  })

  describe('多 key 查询', () => {
    it('返回多个 key 的配置', async () => {
      let callIdx = 0
      collection.get = async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ key: 'max_story_length', value: 1000 }] }
        return { data: [] }
      }
      const result = await mod.main({ keys: ['max_story_length', 'paragraph_length'] }, {})
      expect(result.code).toBe(0)
      expect(result.config.max_story_length).toBe(1000)
      expect(result.config.paragraph_length).toBe(50)
    })
  })

  describe('全量查询', () => {
    it('返回全部已配置项和默认值', async () => {
      collection.get = async () => ({ data: [{ key: 'max_story_length', value: 1000 }] })
      const result = await mod.main({}, {})
      expect(result.code).toBe(0)
      expect(result.config.max_story_length).toBe(1000)
      expect(result.config.token_expire_hours).toBe(24)
    })
  })

  describe('写操作 (setKey/setValue)', () => {
    it('未提供 openid/token 时返回错误', async () => {
      const result = await mod.main({ setKey: 'test_key', setValue: 'test_val' }, {})
      expect(result.code).toBe(-1)
    })

    it('token 无效时返回错误', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ setKey: 'test_key', setValue: 'test_val', openid: 'oid', token: 'bad' }, {})
      expect(result.code).toBe(-1)
    })

    it('更新已有配置', async () => {
      let callIdx = 0
      let updateCalled = false
      collection.get = async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] }
        if (callIdx === 2) return { data: [{ _id: 'doc1', key: 'test_key', value: 'old' }] }
        return { data: [] }
      }
      collection.update = async () => { updateCalled = true; return { updated: 1 } }
      const result = await mod.main({ setKey: 'test_key', setValue: 'new_val', openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(0)
      expect(updateCalled).toBe(true)
    })

    it('新增配置项', async () => {
      let callIdx = 0
      let addCalled = false
      collection.get = async () => {
        callIdx++
        if (callIdx === 1) return { data: [{ _openid: 'oid', token: 'good', is_active: true, expires: Date.now() + 3600000 }] }
        return { data: [] }
      }
      collection.add = async () => { addCalled = true; return { _id: 'new' } }
      const result = await mod.main({ setKey: 'new_key', setValue: 'new_val', openid: 'oid', token: 'good' }, {})
      expect(result.code).toBe(0)
      expect(addCalled).toBe(true)
    })
  })

  describe('错误处理', () => {
    it('DB 错误时返回 -1', async () => {
      collection.get = async () => { throw new Error('DB fail') }
      const result = await mod.main({ key: 'test' }, {})
      expect(result.code).toBe(-1)
    })
  })
})
