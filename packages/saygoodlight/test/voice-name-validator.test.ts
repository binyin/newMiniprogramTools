/**
 * voice-name-validator 单元测试
 *
 * 用例编号: VNV-01 ~ VNV-08
 * 测试分类: 单元测试 (vitest)
 * 测试对象: services/voice-name-validator.ts
 */

import { describe, it, expect } from 'vitest'
import {
  validateRoleName,
  truncateRoleNameForDisplay,
  getNameLength,
  NAME_RULE
} from '../services/voice-name-validator'

describe('voice-name-validator', () => {
  describe('getNameLength', () => {
    it('VNV-01: 英文按字符数', () => {
      expect(getNameLength('hello')).toBe(5)
    })

    it('VNV-01b: 中文每个汉字1', () => {
      expect(getNameLength('贝塔11')).toBe(4)
    })

    it('VNV-01c: 空字符串0', () => {
      expect(getNameLength('')).toBe(0)
    })
  })

  describe('validateRoleName', () => {
    it('VNV-02: 中文8字内允许', () => {
      const r = validateRoleName('小兔子贝塔11')
      expect(r.valid).toBe(true)
    })

    it('VNV-02b: 中文9字拒绝', () => {
      const r = validateRoleName('一二三四五六七八九')
      expect(r.valid).toBe(false)
      expect(r.error).toContain('8')
    })

    it('VNV-02c: 英文20字符内允许', () => {
      const r = validateRoleName('abcdefghijklmnopqrst')
      expect(r.valid).toBe(true)
    })

    it('VNV-02d: 英文21字符拒绝', () => {
      const r = validateRoleName('abcdefghijklmnopqrstu')
      expect(r.valid).toBe(false)
      expect(r.error).toContain('20')
    })

    it('VNV-02e: 空字符串拒绝', () => {
      expect(validateRoleName('').valid).toBe(false)
      expect(validateRoleName('   ').valid).toBe(false)
    })

    it('VNV-02f: 自动trim', () => {
      const r = validateRoleName('  贝塔11  ')
      expect(r.valid).toBe(true)
    })
  })

  describe('truncateRoleNameForDisplay', () => {
    it('VNV-D1: 短名不截断', () => {
      expect(truncateRoleNameForDisplay('贝塔')).toBe('贝塔')
    })

    it('VNV-D2: 长名截断为前4字+...', () => {
      expect(truncateRoleNameForDisplay('小兔子贝塔11')).toBe('小兔子贝...')
    })

    it('VNV-D3: 英文按字符截断', () => {
      expect(truncateRoleNameForDisplay('hello world', 5)).toBe('hello...')
    })

    it('VNV-D4: 空名返回空', () => {
      expect(truncateRoleNameForDisplay('')).toBe('')
    })
  })

  describe('NAME_RULE', () => {
    it('VNV-CONST: 规则值正确', () => {
      expect(NAME_RULE.MAX_CHINESE_CHARS).toBe(8)
      expect(NAME_RULE.MAX_ENGLISH_CHARS).toBe(20)
      expect(NAME_RULE.DISPLAY_MAX_CHARS).toBe(4)
    })
  })
})
