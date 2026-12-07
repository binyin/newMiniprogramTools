import { describe, it, expect } from 'vitest'
import { ShareQueryBuilder, ShareQueryParser } from '../pages/index/share-query'

describe('分享 query 工具 (向后兼容旧 API)', () => {
  describe('ShareQueryBuilder.build - string API', () => {
    it('提示词 <=40字: 完整编码', () => {
      const q = ShareQueryBuilder.build('小兔子去森林')
      expect(q).toBe('p=' + encodeURIComponent('小兔子去森林'))
    })

    it('提示词 >40字: 截断到40字', () => {
      const long = '一只很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长的提示词'
      const q = ShareQueryBuilder.build(long)
      const decoded = decodeURIComponent(q.replace('p=', ''))
      expect(decoded.length).toBe(40)
    })

    it('空提示词: 返回空字符串', () => {
      expect(ShareQueryBuilder.build('')).toBe('')
    })
  })

  describe('ShareQueryParser.parse - 字符串形态', () => {
    it('有效 query: parse(...).prompt 等于解码后提示词', () => {
      const result = ShareQueryParser.parse('p=' + encodeURIComponent('小兔子'))
      expect(result.prompt).toBe('小兔子')
    })

    it('空 query: 所有字段为 null', () => {
      const empty = ShareQueryParser.parse('')
      expect(empty.prompt).toBeNull()
      const undef = ShareQueryParser.parse(undefined as any)
      expect(undef.prompt).toBeNull()
    })
  })
})
