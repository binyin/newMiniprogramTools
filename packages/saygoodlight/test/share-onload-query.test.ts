import { describe, it, expect } from 'vitest'
import { ShareQueryParser } from '../pages/index/share-query'

function onLoadBuildRawQuery(options: any): string {
  let rawQuery = ''
  if (options?.query) {
    const q = options.query
    if (typeof q === 'string') {
      rawQuery = q
    } else if (q && typeof q === 'object') {
      const parts: string[] = []
      for (const [k, v] of Object.entries(q)) {
        if (v == null) continue
        parts.push(k + '=' + (typeof v === 'string' ? v : String(v)))
      }
      rawQuery = parts.join('&')
    } else {
      rawQuery = String(q)
    }
  } else {
    const parts: string[] = []
    for (const [k, v] of Object.entries(options || {})) {
      if (k === 'query' || v == null) continue
      parts.push(k + '=' + encodeURIComponent(String(v)))
    }
    rawQuery = parts.join('&')
  }
  return rawQuery
}

function buggyBuildRawQuery(options: any): string {
  return options?.p ? `p=${options.p}` : (options?.query || '')
}

function buggyStringObjectQuery(options: any): string {
  if (options?.query) {
    return typeof options.query === 'string' ? options.query : String(options.query)
  }
  return ''
}

describe('onLoad query 解析回归 (index.js)', () => {
  describe('旧实现 (regression — 对比)', () => {
    it('复现: 微信分享卡片 options 包含 v/s/f 时被丢', () => {
      const raw = buggyBuildRawQuery({
        p: '小兔子',
        v: 'speech:test123',
        s: 'share_abcdefghijklmnop',
        f: 'oP5xY789abcdefghijklmnopqrst'
      })
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.voiceUri).toBeNull()
      expect(parsed.shareId).toBeNull()
      expect(parsed.fromOpenid).toBeNull()
    })

    it('复现: options.query 是对象 (微信分享新行为) → String() 退化成 [object Object]', () => {
      const raw = buggyStringObjectQuery({
        query: { p: '讲一个故事', vid: 'a1b2c3d4e5f6a1b2c3d4e5f6', s: 'share_xxx', a: '1' }
      })
      expect(raw).toBe('[object Object]')
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.prompt).toBeNull()
      expect(parsed.voiceId).toBeNull()
    })
  })

  describe('修复后 (index.js onLoad 实际逻辑)', () => {
    it('微信分享卡片: 完整保留 v/s/f/a', () => {
      const raw = onLoadBuildRawQuery({
        p: '小兔子',
        v: 'speech:test123',
        s: 'share_abcdefghijklmnop',
        f: 'oP5xY789abcdefghijklmnopqrst',
        a: '1'
      })
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.prompt).toBe('小兔子')
      expect(parsed.voiceUri).toBe('speech:test123')
      expect(parsed.shareId).toBe('share_abcdefghijklmnop')
      expect(parsed.fromOpenid).toBe('oP5xY789abcdefghijklmnopqrst')
    })

    it('options.query 是对象 (微信新行为) → 序列化回 k=v 串 (回归 a.substring crash 之后的二次 bug)', () => {
      const raw = onLoadBuildRawQuery({
        query: { p: '讲一个故事', vid: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', s: 'share_abc1234567890123', f: 'oP5xY789abcdefghijklmnopqrst' }
      })
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.prompt).toBe('讲一个故事')
      expect(parsed.voiceId).toBe('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4')
      expect(parsed.shareId).toBe('share_abc1234567890123')
      expect(parsed.fromOpenid).toBe('oP5xY789abcdefghijklmnopqrst')
    })

    it('兼容旧版 options.query 字符串', () => {
      const raw = onLoadBuildRawQuery({
        query: 'p=' + encodeURIComponent('小兔子')
      })
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.prompt).toBe('小兔子')
    })

    it('空 options: 解析为空', () => {
      const parsed = ShareQueryParser.parse(onLoadBuildRawQuery(undefined))
      expect(parsed.prompt).toBeNull()
      expect(parsed.voiceUri).toBeNull()
    })

    it('options 只有 p (老兼容): 解析出 prompt', () => {
      const raw = onLoadBuildRawQuery({ p: '小兔子' })
      const parsed = ShareQueryParser.parse(raw)
      expect(parsed.prompt).toBe('小兔子')
      expect(parsed.voiceUri).toBeNull()
    })
  })
})