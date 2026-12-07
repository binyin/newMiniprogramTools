/**
 * voice-name 单元测试
 *
 * 用例编号: VM-NAME-01 ~ VM-NAME-08
 * 测试分类: 单元测试 (vitest)
 * 测试对象: cloudfunctions/voice-manager/voice-name.js
 *
 * 覆盖:
 * - getNameLength: 字符串长度计算
 * - validateDisplayName: 用户输入校验（中文/英文/混合/空/超长）
 * - generateCustomName: customName生成规则（确定性、唯一性、长度、字符集）
 * - truncateForDisplay: UI显示截断
 */

import { describe, it, expect } from 'vitest'
import {
  getNameLength,
  validateDisplayName,
  generateCustomName,
  truncateForDisplay,
  NAME_RULE
} from '../../cloudfunctions/voice-manager/voice-name.js'

describe('voice-name', () => {
  describe('getNameLength', () => {
    it('VM-NAME-01: 英文按字符数计', () => {
      expect(getNameLength('hello')).toBe(5)
      expect(getNameLength('Mike')).toBe(4)
    })

    it('VM-NAME-01b: 中文每个汉字算1', () => {
      expect(getNameLength('贝塔11')).toBe(4)
      expect(getNameLength('小兔子')).toBe(3)
    })

    it('VM-NAME-01c: 空字符串和null', () => {
      expect(getNameLength('')).toBe(0)
      expect(getNameLength(null)).toBe(0)
    })
  })

  describe('validateDisplayName', () => {
    it('VM-NAME-02: 中文≤8个允许', () => {
      const r = validateDisplayName('小兔子贝塔11')
      expect(r.valid).toBe(true)
      expect(r.kind).toBe('chinese')
    })

    it('VM-NAME-02b: 中文>8个拒绝', () => {
      const r = validateDisplayName('一二三四五六七八九') // 9个汉字
      expect(r.valid).toBe(false)
      expect(r.error).toContain('8')
    })

    it('VM-NAME-02c: 英文≤20个允许', () => {
      const r = validateDisplayName('abcdefghijklmnopqrst') // 20 chars
      expect(r.valid).toBe(true)
      expect(r.kind).toBe('english')
    })

    it('VM-NAME-02d: 英文>20个拒绝', () => {
      const r = validateDisplayName('abcdefghijklmnopqrstu') // 21 chars
      expect(r.valid).toBe(false)
      expect(r.error).toContain('20')
    })

    it('VM-NAME-02e: 空字符串拒绝', () => {
      expect(validateDisplayName('').valid).toBe(false)
      expect(validateDisplayName('   ').valid).toBe(false)
    })

    it('VM-NAME-02f: null/非字符串拒绝', () => {
      expect(validateDisplayName(null).valid).toBe(false)
      expect(validateDisplayName(undefined).valid).toBe(false)
      expect(validateDisplayName(123).valid).toBe(false)
    })

    it('VM-NAME-02g: 自动trim', () => {
      const r = validateDisplayName('  贝塔11  ')
      expect(r.valid).toBe(true)
      expect(r.length).toBe(4)
    })
  })

  describe('generateCustomName', () => {
    it('VM-NAME-03: 标准openid+中文名 → <openid10>_<md5前6>', () => {
      const result = generateCustomName('oWK9j3cRlgAexr-LDkOxU9p97ey4', '贝塔11')
      // "oWK9j3cRlgAexr-LDkOxU9p97ey4" 前10位 = "oWK9j3cRlg"
      expect(result).toMatch(/^oWK9j3cRlg_[a-f0-9]{6}$/)
    })

    it('VM-NAME-03b: 标准openid+英文名 → 同样规则', () => {
      const result = generateCustomName('oWK9j3cRlgAexr-LDkOxU9p97ey4', 'Mike')
      expect(result).toMatch(/^oWK9j3cRlg_[a-f0-9]{6}$/)
    })

    it('VM-NAME-04: 同一name+openid → 相同customName（确定性）', () => {
      const a = generateCustomName('user123', '贝塔')
      const b = generateCustomName('user123', '贝塔')
      expect(a).toBe(b)
    })

    it('VM-NAME-05: 不同openid+相同name → 不同customName（账户区分）', () => {
      const a = generateCustomName('userAAA', '贝塔')
      const b = generateCustomName('userBBB', '贝塔')
      expect(a).not.toBe(b)
    })

    it('VM-NAME-06: 相同openid+不同name → 不同customName（名称区分）', () => {
      const a = generateCustomName('userXXX', '贝塔')
      const b = generateCustomName('userXXX', '阿尔法')
      expect(a).not.toBe(b)
    })

    it('VM-NAME-07: 字符集只含 [a-zA-Z0-9_-]', () => {
      const result = generateCustomName('oWK9j3cRlgAexr-LDkOxU9p97ey4', '中文!@#')
      expect(result).toMatch(/^[a-zA-Z0-9_-]+$/)
    })

    it('VM-NAME-08: 长度 ≤64字符（硅基流动限制）', () => {
      const result = generateCustomName('oWK9j3cRlgAexr-LDkOxU9p97ey4', '很长的角色名字'.repeat(10))
      expect(result.length).toBeLessThanOrEqual(64)
    })

    it('VM-NAME-08b: 边界值 openid短于10位时取全部', () => {
      const result = generateCustomName('abc', '贝塔')
      expect(result).toMatch(/^abc_[a-f0-9]{6}$/)
    })

    it('VM-NAME-08c: 缺参抛错', () => {
      expect(() => generateCustomName('', '贝塔')).toThrow()
      expect(() => generateCustomName('user', '')).toThrow()
    })
  })

  describe('truncateForDisplay', () => {
    it('VM-NAME-D1: 短名不截断', () => {
      expect(truncateForDisplay('贝塔')).toBe('贝塔')
    })

    it('VM-NAME-D2: 长名截断为前4字+...', () => {
      expect(truncateForDisplay('小兔子贝塔11', 4)).toBe('小兔子贝...')
    })

    it('VM-NAME-D3: 默认截断4字', () => {
      expect(truncateForDisplay('一二三四五六七八')).toBe('一二三四...')
    })

    it('VM-NAME-D4: 英文按字符截断', () => {
      expect(truncateForDisplay('hello world', 5)).toBe('hello...')
    })

    it('VM-NAME-D5: 空名返回空', () => {
      expect(truncateForDisplay('')).toBe('')
    })
  })

  describe('NAME_RULE 常量', () => {
    it('VM-NAME-CONST: 规则值正确', () => {
      expect(NAME_RULE.MAX_CHINESE_CHARS).toBe(8)
      expect(NAME_RULE.MAX_ENGLISH_CHARS).toBe(20)
      expect(NAME_RULE.OPENID_PREFIX_LEN).toBe(10)
      expect(NAME_RULE.NAME_HASH_LEN).toBe(6)
    })
  })
})
