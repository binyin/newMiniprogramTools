import { describe, it, expect, beforeEach } from 'vitest'
import {
  MAX_PENDING_SHARE_QUERY_AGE_MS,
  consumePendingShareQuery
} from '../pages/index/share-receiver'

describe('share-receiver.consumePendingShareQuery', () => {
  let globalData: any
  const BASE_TIME = 1700000000000
  const VALID_QUERY = 'p=' + encodeURIComponent('讲一个小故事') + '&f=oabcdefghij1234567890&s=share_abc1234567890123&a=1'

  beforeEach(() => {
    globalData = {}
  })

  describe('cold-start detection', () => {
    it('pendingShareQuery 为 null → 返回 null', () => {
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })

    it('pendingShareQuery 为 undefined → 返回 null', () => {
      globalData.pendingShareQuery = undefined
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })

    it('globalData 缺失 → 返回 null (不抛错)', () => {
      expect(() => consumePendingShareQuery(undefined as any, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(undefined as any, BASE_TIME)).toBeNull()
    })
  })

  describe('TTL 边界', () => {
    it(`age = ${MAX_PENDING_SHARE_QUERY_AGE_MS - 1000} ms → 通过`, () => {
      globalData.pendingShareQuery = { query: VALID_QUERY, receivedAt: BASE_TIME - (MAX_PENDING_SHARE_QUERY_AGE_MS - 1000) }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).not.toBeNull()
      expect(result!.prompt).toBe('讲一个小故事')
    })

    it(`age = ${MAX_PENDING_SHARE_QUERY_AGE_MS} ms (边界) → 丢弃`, () => {
      globalData.pendingShareQuery = { query: VALID_QUERY, receivedAt: BASE_TIME - MAX_PENDING_SHARE_QUERY_AGE_MS }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })

    it(`age = ${MAX_PENDING_SHARE_QUERY_AGE_MS + 1000} ms → 丢弃`, () => {
      globalData.pendingShareQuery = { query: VALID_QUERY, receivedAt: BASE_TIME - (MAX_PENDING_SHARE_QUERY_AGE_MS + 1000) }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })

    it('future receivedAt (clock skew) → 丢弃', () => {
      globalData.pendingShareQuery = { query: VALID_QUERY, receivedAt: BASE_TIME + 60000 }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })
  })

  describe('consume-first 防 race', () => {
    it('consume 后 pendingShareQuery 必清空,即使 parse 失败', () => {
      globalData.pendingShareQuery = { query: '', receivedAt: BASE_TIME }
      consumePendingShareQuery(globalData, BASE_TIME)
      expect(globalData.pendingShareQuery).toBeNull()
    })

    it('并发调用两次都拿到值 → 第二次拿到 null (已 consume)', () => {
      globalData.pendingShareQuery = { query: VALID_QUERY, receivedAt: BASE_TIME }
      const first = consumePendingShareQuery(globalData, BASE_TIME)
      const second = consumePendingShareQuery(globalData, BASE_TIME)
      expect(first).not.toBeNull()
      expect(second).toBeNull()
    })
  })

  describe('非字符串 query 防御 (回归 a.substring crash)', () => {
    it('query 是 number → 不抛错,返回 null', () => {
      globalData.pendingShareQuery = { query: 12345 as any, receivedAt: BASE_TIME }
      expect(() => consumePendingShareQuery(globalData, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(globalData, BASE_TIME)).toBeNull()
      expect(globalData.pendingShareQuery).toBeNull()
    })

    it('query 是 object (空对象) → 不抛错,返回 null', () => {
      globalData.pendingShareQuery = { query: {} as any, receivedAt: BASE_TIME }
      expect(() => consumePendingShareQuery(globalData, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(globalData, BASE_TIME)).toBeNull()
    })

    it('query 是 boolean → 不抛错,返回 null', () => {
      globalData.pendingShareQuery = { query: true as any, receivedAt: BASE_TIME }
      expect(() => consumePendingShareQuery(globalData, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(globalData, BASE_TIME)).toBeNull()
    })

    it('query 是 null → 不抛错,返回 null', () => {
      globalData.pendingShareQuery = { query: null as any, receivedAt: BASE_TIME }
      expect(() => consumePendingShareQuery(globalData, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(globalData, BASE_TIME)).toBeNull()
    })

    it('query 是 array → 不抛错,返回 null', () => {
      globalData.pendingShareQuery = { query: ['p=hello'] as any, receivedAt: BASE_TIME }
      expect(() => consumePendingShareQuery(globalData, BASE_TIME)).not.toThrow()
      expect(consumePendingShareQuery(globalData, BASE_TIME)).toBeNull()
    })
  })

  describe('完整字段解析', () => {
    it('含 voiceUri / shareId / fromOpenid → 完整 ParsedShareQuery', () => {
      const query = 'p=test&v=voice-uri-123&s=share_abc1234567890123&f=oabcdefghij1234567890'
      globalData.pendingShareQuery = { query, receivedAt: BASE_TIME }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toEqual({
        prompt: 'test',
        voiceId: null,
        voiceUri: 'voice-uri-123',
        shareId: 'share_abc1234567890123',
        fromOpenid: 'oabcdefghij1234567890'
      })
    })

    it('允许遗留的 a= 参数被忽略 (旧版本分享卡片兼容)', () => {
      const query = 'p=test&v=voice-uri-123&s=share_abc1234567890123&f=oabcdefghij1234567890&a=1'
      globalData.pendingShareQuery = { query, receivedAt: BASE_TIME }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toEqual({
        prompt: 'test',
        voiceId: null,
        voiceUri: 'voice-uri-123',
        shareId: 'share_abc1234567890123',
        fromOpenid: 'oabcdefghij1234567890'
      })
    })

    it('无 prompt → 返回 null (虽然其他字段有)', () => {
      globalData.pendingShareQuery = { query: 'f=oabcdefghij1234567890&s=share_abc1234567890123', receivedAt: BASE_TIME }
      const result = consumePendingShareQuery(globalData, BASE_TIME)
      expect(result).toBeNull()
    })
  })
})
