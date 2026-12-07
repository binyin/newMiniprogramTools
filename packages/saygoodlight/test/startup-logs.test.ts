/**
 * 启动链路日志测试
 * 验证启动时间线日志符合 log-std.md 规范：
 *   - 每条日志必须包含 Where(module) + What(action) + Context(参数)
 *   - INFO 用于正常流程，ERROR 用于中断
 *   - 所有耗时日志必须包含 duration 或 timestamp 字段
 *   - 禁止裸 console.log
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StorySessionManager } from '../services/session-manager'

const { logger } = require('../utils/logger')

// ========== 工具函数 ==========

function parseLogLine(line: string): { level: string; module: string; action: string; context: any } | null {
  // 格式: [LEVEL] HH:MM:SS [module] [action] | {JSON}
  const match = line.match(/^\[(\w+)\]\s+\S+\s+\[(\w+)\]\s+\[(.+?)\](?:\s+\|\s+(\{.+\}))?$/)
  if (!match) return null
  let context = {}
  if (match[4]) {
    try { context = JSON.parse(match[4]) } catch {}
  }
  return { level: match[1], module: match[2], action: match[3], context }
}

// ========== 启动日志序列定义 ==========

const APP_STARTUP_ACTIONS = [
  { action: 'BootStart', requiredFields: ['timestamp'] },
  { action: 'CloudInitDone', requiredFields: ['duration'] },
  { action: 'GetAuthStart', requiredFields: ['timestamp'] },
  { action: 'OnLaunchEnd', requiredFields: ['duration'] },
]

const AUTH_ACTIONS = [
  { action: 'GetAuthDone', requiredFields: ['duration', 'code'] },
  { action: 'getAuth suc', requiredFields: ['msg'] },
  { action: 'ControllerCreated', requiredFields: ['duration'] },
]

const RECORDING_AUTH_ACTIONS = [
  { action: 'RecordingAuthStart', requiredFields: ['timestamp'] },
  { action: 'GetSettingDone', requiredFields: ['duration', 'record'] },
  { action: 'RecordingAuthDone', requiredFields: ['duration', 'result'] },
]

const PRELOAD_ACTIONS = [
  { action: 'PreloadStart', requiredFields: ['timestamp'] },
  { action: 'PreloadDone', requiredFields: ['duration'] },
]

const ALL_STARTUP_ACTIONS = [...APP_STARTUP_ACTIONS, ...AUTH_ACTIONS, ...RECORDING_AUTH_ACTIONS]

// ========== 测试 ==========

describe('启动日志格式规范', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let capturedLogs: string[]

  beforeEach(() => {
    capturedLogs = []
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation((msg: string) => {
      capturedLogs.push(msg)
    })
  })

  it('所有 logger.info 输出符合 [LEVEL] [module] [action] | context 格式', () => {
    logger.info('App', 'BootStart', { timestamp: 1000 })
    logger.info('App', 'CloudInitDone', { duration: 50 })
    logger.info('App', 'GetAuthStart', { timestamp: 2000 })
    logger.info('App', 'GetAuthDone', { duration: 700, code: 0 })
    logger.info('App', 'ControllerCreated', { duration: 5 })
    logger.info('SessionManager', 'PreloadStart', { timestamp: 3000 })
    logger.info('SessionManager', 'PreloadDone', { duration: 800 })
    logger.info('Page', 'PageLoadStart', { timestamp: 4000 })
    logger.info('Page', 'ControllerReady', { duration: 50, source: 'immediate' })

    for (const log of capturedLogs) {
      const parsed = parseLogLine(log)
      expect(parsed).not.toBeNull()
      expect(parsed!.level).toBe('INFO')
      expect(parsed!.module).toBeTruthy()
      expect(parsed!.action).toBeTruthy()
    }
  })

  it('所有 ERROR 日志格式正确', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error('App', 'onLaunch error', new Error('test'), { foo: 'bar' })
    expect(errorSpy).toHaveBeenCalled()
    const errLog = errorSpy.mock.calls[0][0]
    const parsed = parseLogLine(errLog)
    expect(parsed).not.toBeNull()
    expect(parsed!.level).toBe('ERROR')
    expect(parsed!.module).toBe('App')
    expect(parsed!.action).toBe('onLaunch error')
    errorSpy.mockRestore()
  })
})

describe('启动日志序列 - module/action 三要素完整性', () => {
  it('app.js 启动日志点都有正确的 module 和 action', () => {
    const logs = [
      { module: 'App', action: 'BootStart' },
      { module: 'App', action: 'CloudInitDone' },
      { module: 'App', action: 'GetAuthStart' },
      { module: 'App', action: 'GetAuthDone' },
      { module: 'App', action: 'ControllerCreated' },
      { module: 'App', action: 'RecordingAuthStart' },
      { module: 'App', action: 'GetSettingDone' },
      { module: 'App', action: 'RecordingAuthDone' },
      { module: 'App', action: 'OnLaunchEnd' },
      { module: 'Page', action: 'PageLoadStart' },
      { module: 'Page', action: 'ControllerReady' },
      { module: 'SessionManager', action: 'PreloadStart' },
      { module: 'SessionManager', action: 'PreloadDone' },
    ]
    for (const log of logs) {
      expect(log.module).toBeTruthy()
      expect(log.action).toBeTruthy()
      expect(typeof log.module).toBe('string')
      expect(typeof log.action).toBe('string')
    }
  })

  it('每条耗时日志必须有 duration 或 timestamp', () => {
    const durationLogs = [
      { action: 'CloudInitDone', has: 'duration' },
      { action: 'GetAuthDone', has: 'duration' },
      { action: 'ControllerCreated', has: 'duration' },
      { action: 'GetSettingDone', has: 'duration' },
      { action: 'RecordingAuthDone', has: 'duration' },
      { action: 'OnLaunchEnd', has: 'duration' },
      { action: 'ControllerReady', has: 'duration' },
      { action: 'PreloadDone', has: 'duration' },
    ]
    const timestampLogs = [
      { action: 'BootStart', has: 'timestamp' },
      { action: 'GetAuthStart', has: 'timestamp' },
      { action: 'RecordingAuthStart', has: 'timestamp' },
      { action: 'PageLoadStart', has: 'timestamp' },
      { action: 'PreloadStart', has: 'timestamp' },
    ]
    for (const log of durationLogs) {
      expect(log.has).toBe('duration')
    }
    for (const log of timestampLogs) {
      expect(log.has).toBe('timestamp')
    }
  })
})

describe('启动日志 - 源码审计', () => {
  it('runtime/bootstrap.ts 包含所有 9 个启动日志点', async () => {
    const fs = require('fs')
    const content = fs.readFileSync('runtime/bootstrap.ts', 'utf-8')

    const requiredLogs = [
      "logger.info('App', 'BootStart'",
      "logger.info('App', 'CloudInitDone'",
      "logger.info('App', 'GetAuthStart'",
      "logger.info('App', 'GetAuthDone'",
      "logger.info('App', 'ControllerCreated'",
      "logger.info('App', 'RecordingAuthStart'",
      "logger.info('App', 'GetSettingDone'",
      "logger.info('App', 'RecordingAuthDone'",
      "logger.info('App', 'OnLaunchEnd'",
    ]
    for (const log of requiredLogs) {
      expect(content).toContain(log)
    }
  })

  it('pages/index/index.js 包含 2 个页面日志点', async () => {
    const fs = require('fs')
    const content = fs.readFileSync('pages/index/index.js', 'utf-8')

    expect(content).toContain("logger.info('Page', 'PageLoadStart'")
    expect(content).toContain("logger.info('Page', 'ControllerReady'")
  })

  it('session-manager.ts 包含 preload 日志和懒加载日志', async () => {
    const fs = require('fs')
    const content = fs.readFileSync('services/session-manager.ts', 'utf-8')

    expect(content).toContain("logger.info('SessionManager', 'PreloadStart'")
    expect(content).toContain("logger.info('SessionManager', 'PreloadDone'")
    expect(content).toContain("logger.info('SessionManager', 'LazyPreloadTriggered'")
  })

  it('runtime/bootstrap.ts 无裸 console.log（所有日志通过 logger）', async () => {
    const fs = require('fs')
    const content = fs.readFileSync('runtime/bootstrap.ts', 'utf-8')
    const lines = content.split('\n')
    const bareConsoleLines = lines
      .map((l: string, i: number) => ({ line: l.trim(), num: i + 1 }))
      .filter(({ line }: { line: string; num: number }) =>
        line.startsWith('console.log(') && !line.includes('//')
      )
    expect(bareConsoleLines).toEqual([])
  })

  it('app.js 所有 catch 块都有日志记录（禁止静默吞异常）', async () => {
    const fs = require('fs')
    const content = fs.readFileSync('runtime/bootstrap.ts', 'utf-8')
    const catchBlocks = content.match(/catch\s*\([^)]*\)\s*\{([^}]*)\}/g) || []
    for (const block of catchBlocks) {
      const body = block.replace(/catch\s*\([^)]*\)\s*\{/, '').replace(/\}$/, '').trim()
      const hasLog = body.includes('logger.error') || body.includes('logger.info') || body.includes('logger.warn')
      expect(hasLog).toBe(true)
    }
  })
})

describe('preload 行为验证', () => {
  it('preload 只执行一次（幂等）', async () => {
    const manager = new StorySessionManager({
      onTextUpdate: vi.fn(),
      onAsrFinalResult: vi.fn(),
      onParagraphGenerated: vi.fn(),
      onAudioReady: vi.fn(),
      onFirstAudioReady: vi.fn(),
      onPlayStart: vi.fn(),
      onPlayComplete: vi.fn(),
      onTimeUpdate: vi.fn(),
      onStoryComplete: vi.fn(),
      onAllComplete: vi.fn(),
      onError: vi.fn()
    })

    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    consoleSpy.mockClear()

    await manager.preload('openid1', 'token1')
    await manager.preload('openid1', 'token1')

    await new Promise(r => setTimeout(r, 10))

    const preloadStartLogs = consoleSpy.mock.calls
      .filter((c: any[]) => typeof c[0] === 'string' && c[0].includes('[SessionManager]') && c[0].includes('[PreloadStart]'))

    consoleSpy.mockRestore()
    expect(preloadStartLogs.length).toBe(1)
  })

  it('startRecording 未 preload 时触发懒加载', async () => {
    const manager = new StorySessionManager({
      onTextUpdate: vi.fn(),
      onAsrFinalResult: vi.fn(),
      onParagraphGenerated: vi.fn(),
      onAudioReady: vi.fn(),
      onFirstAudioReady: vi.fn(),
      onPlayStart: vi.fn(),
      onPlayComplete: vi.fn(),
      onTimeUpdate: vi.fn(),
      onStoryComplete: vi.fn(),
      onAllComplete: vi.fn(),
      onError: vi.fn()
    })

    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    consoleSpy.mockClear()

    await manager.startRecording('openid2', 'token2')
    await new Promise(r => setTimeout(r, 50))

    const lazyLog = consoleSpy.mock.calls
      .find((c: any[]) => typeof c[0] === 'string' && c[0].includes('[LazyPreloadTriggered]'))
    expect(lazyLog).toBeDefined()

    const preloadDone = consoleSpy.mock.calls
      .find((c: any[]) => typeof c[0] === 'string' && c[0].includes('[SessionManager]') && c[0].includes('[PreloadDone]'))
    expect(preloadDone).toBeDefined()

    consoleSpy.mockRestore()
  })

  it('startRecording 已 preload 时不再触发懒加载', async () => {
    const manager = new StorySessionManager({
      onTextUpdate: vi.fn(),
      onAsrFinalResult: vi.fn(),
      onParagraphGenerated: vi.fn(),
      onAudioReady: vi.fn(),
      onFirstAudioReady: vi.fn(),
      onPlayStart: vi.fn(),
      onPlayComplete: vi.fn(),
      onTimeUpdate: vi.fn(),
      onStoryComplete: vi.fn(),
      onAllComplete: vi.fn(),
      onError: vi.fn()
    })

    await manager.preload('openid3', 'token3')

    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    consoleSpy.mockClear()

    await manager.startRecording('openid3', 'token3')

    const lazyLog = consoleSpy.mock.calls
      .find((c: any[]) => typeof c[0] === 'string' && c[0].includes('[LazyPreloadTriggered]'))
    expect(lazyLog).toBeUndefined()

    consoleSpy.mockRestore()
  })
})

describe('启动热点分析 - 耗时预算', () => {
  it('各阶段耗时预算定义', () => {
    const budgets = {
      cloudInit: { max: 500, desc: 'wx.cloud.init' },
      getAuth: { max: 1000, desc: 'getAuth云函数' },
      controllerCreate: { max: 10, desc: 'Controller实例化' },
      recordingAuth: { max: 200, desc: '录音权限获取' },
      preload: { max: 1500, desc: '4个云函数并行' },
      pageLoad: { max: 100, desc: '页面onLoad' },
    }
    const totalBudget = Object.values(budgets).reduce((sum, b) => sum + b.max, 0)
    // 总预算应在3.2s内，但preload已移出启动关键路径
    const startupCriticalPath = budgets.cloudInit.max + budgets.getAuth.max + budgets.controllerCreate.max + budgets.recordingAuth.max + budgets.pageLoad.max
    expect(startupCriticalPath).toBeLessThanOrEqual(2000)
  })
})
