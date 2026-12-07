/**
 * date.util.test.ts
 *
 * 覆盖 services/date.util.ts:toDateOnly 单元函数
 *   - 标准 ISO 字符串截断到 yyyy-mm-dd
 *   - null / undefined / 空字符串 / 非 ISO 输入的兼容
 *
 * 用途: settings.wxml 会员到期日只显示日期，不暴露时分秒
 */

import { describe, it, expect } from 'vitest'
import { toDateOnly } from '../../services/date.util.js'

describe('toDateOnly', () => {
  it('标准 ISO 字符串截断到 yyyy-mm-dd', () => {
    expect(toDateOnly('2026-07-24T08:25:21.864Z')).toBe('2026-07-24')
  })

  it('UTC+8 时区下 ISO 字符串也能正确取日期部分', () => {
    expect(toDateOnly('2026-12-31T23:59:59.999+08:00')).toBe('2026-12-31')
  })

  it('已经是 yyyy-mm-dd 时原样返回', () => {
    expect(toDateOnly('2026-07-24')).toBe('2026-07-24')
  })

  it('null 返回 null', () => {
    expect(toDateOnly(null)).toBe(null)
  })

  it('undefined 返回 null', () => {
    expect(toDateOnly(undefined)).toBe(null)
  })

  it('空字符串返回 null', () => {
    expect(toDateOnly('')).toBe(null)
  })

  it('不含 T 分隔符的非 ISO 字符串原样返回（不强行截断）', () => {
    expect(toDateOnly('not-a-date')).toBe('not-a-date')
  })

  it('数字时间戳因不含 T 分隔符原样返回（云函数不会传这种格式，保留兼容）', () => {
    const ts = new Date('2026-07-24T08:25:21.864Z').getTime()
    const result = toDateOnly(ts)
    expect(result).toBe(String(ts))
  })
})
