/**
 * uploadLog 云函数核心逻辑单元测试
 * TDD: 先写测试，再实现
 */

import { describe, it, expect } from 'vitest'

// 提取 uploadLog 中的验证逻辑作为纯函数
const VALID_LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG']
const REQUIRED_FIELDS = ['level', 'module', 'action', 'timestamp']

function validateLog(entry: any): string | null {
  if (!entry || typeof entry !== 'object') {
    return 'invalid log entry'
  }
  for (const field of REQUIRED_FIELDS) {
    if (entry[field] === undefined || entry[field] === null) {
      return `missing field: ${field}`
    }
  }
  if (!VALID_LEVELS.includes(entry.level)) {
    return 'invalid level'
  }
  return null
}

function buildLogEntry(entry: any, openid: string) {
  const error = validateLog(entry)
  if (error) return null
  return {
    openid: entry.openid || openid,
    level: entry.level,
    module: entry.module,
    action: entry.action,
    context: entry.context || {},
    error: entry.error || null,
    client_info: entry.client_info || {},
    timestamp: new Date(entry.timestamp),
    expire_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  }
}

// ====== validateLog 测试 ======
describe('validateLog', () => {
  it('拒绝 null 输入', () => {
    expect(validateLog(null)).toBe('invalid log entry')
  })

  it('拒绝 undefined 输入', () => {
    expect(validateLog(undefined)).toBe('invalid log entry')
  })

  it('拒绝非对象输入（字符串）', () => {
    expect(validateLog('hello')).toBe('invalid log entry')
  })

  it('拒绝缺失 level 字段', () => {
    expect(validateLog({ module: 'Test', action: 'start', timestamp: '2026-01-01T00:00:00Z' }))
      .toBe('missing field: level')
  })

  it('拒绝缺失 module 字段', () => {
    expect(validateLog({ level: 'INFO', action: 'start', timestamp: '2026-01-01T00:00:00Z' }))
      .toBe('missing field: module')
  })

  it('拒绝缺失 action 字段', () => {
    expect(validateLog({ level: 'INFO', module: 'Test', timestamp: '2026-01-01T00:00:00Z' }))
      .toBe('missing field: action')
  })

  it('拒绝缺失 timestamp 字段', () => {
    expect(validateLog({ level: 'INFO', module: 'Test', action: 'start' }))
      .toBe('missing field: timestamp')
  })

  it('拒绝无效的 level 值', () => {
    expect(validateLog({ level: 'UNKNOWN', module: 'Test', action: 'start', timestamp: '2026-01-01T00:00:00Z' }))
      .toBe('invalid level')
  })

  it('接受有效的 INFO 条目', () => {
    expect(validateLog({ level: 'INFO', module: 'Test', action: 'start', timestamp: '2026-01-01T00:00:00Z' }))
      .toBeNull()
  })

  it('接受有效的 ERROR 条目', () => {
    expect(validateLog({ level: 'ERROR', module: 'Test', action: 'crash', timestamp: '2026-01-01T00:00:00Z' }))
      .toBeNull()
  })

  it('接受有效的 WARN 条目', () => {
    expect(validateLog({ level: 'WARN', module: 'Test', action: 'timeout', timestamp: '2026-01-01T00:00:00Z' }))
      .toBeNull()
  })

  it('接受有效的 DEBUG 条目', () => {
    expect(validateLog({ level: 'DEBUG', module: 'Test', action: 'trace', timestamp: '2026-01-01T00:00:00Z' }))
      .toBeNull()
  })
})

// ====== buildLogEntry 测试 ======
describe('buildLogEntry', () => {
  const validEntry = {
    level: 'INFO',
    module: 'Test',
    action: 'test',
    timestamp: '2026-05-22T10:00:00Z',
    context: { key: 'value' }
  }

  it('构建条目包含 openid', () => {
    const result = buildLogEntry(validEntry, 'openid_123')
    expect(result).not.toBeNull()
    expect(result!.openid).toBe('openid_123')
  })

  it('使用条目自带的 openid 优先', () => {
    const entry = { ...validEntry, openid: 'custom_openid' }
    const result = buildLogEntry(entry, 'default_openid')
    expect(result!.openid).toBe('custom_openid')
  })

  it('context 默认为空对象', () => {
    const entry = { level: 'INFO', module: 'Test', action: 'start', timestamp: '2026-01-01T00:00:00Z' }
    const result = buildLogEntry(entry, 'test')
    expect(result!.context).toEqual({})
  })

  it('client_info 默认为空对象', () => {
    const entry = { level: 'INFO', module: 'Test', action: 'start', timestamp: '2026-01-01T00:00:00Z' }
    const result = buildLogEntry(entry, 'test')
    expect(result!.client_info).toEqual({})
  })

  it('error 默认为 null', () => {
    const entry = { level: 'ERROR', module: 'Test', action: 'fail', timestamp: '2026-01-01T00:00:00Z', error: null }
    const result = buildLogEntry(entry, 'test')
    expect(result!.error).toBeNull()
  })

  it('无效条目返回 null', () => {
    expect(buildLogEntry(null, 'test')).toBeNull()
    expect(buildLogEntry({}, 'test')).toBeNull()
  })
})
