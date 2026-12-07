/**
 * =============================================================================
 * 覆盖 bug: 长按打断后 ripple 不消失
 *   用户首次录音时 cleanStoryAudioCache 报空对象 warn（background noise）
 *   + handleLongPressTrigger 在 controller.start() reject 时未清 ripple UI
 *
 * 关注：
 *   1) handleLongPressTrigger catch 时必须把 recordingActive/showWaveform/
 *      isRecording/isLoading 全部归零 (Plan A)
 *   2) onStoryInterrupted 也顺手清 ripple 状态 (Plan A)
 *   3) cleanStoryAudioCache 在目录不存在时静默 return，不再打印 warn
 *      （logger.warn(..., e) 中 Error 对象被格式化为空对象会误导排障）
 *
 * 仅用 mock 单元测试，不依赖 IDE 9420
 * =============================================================================
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setupWxMock, teardownWxMock } from './wx-mock'
import { IndexLogic } from '../pages/index/index.logic'
import { CacheManager } from '../services/cache-manager'
const { logger } = require('../utils/logger')

function createMockPage(initial: Partial<any> = {}) {
  const data: Record<string, any> = {
    recordingActive: false,
    showWaveform: false,
    isRecording: false,
    isLoading: false,
    isPlaying: false,
    currentParagraphText: '',
    displayTitle: 'Panda睡前故事',
    progress: 0,
    chapterInfo: '',
    statusText: '',
    showCancelHint: false,
    voiceText: '',
    sleepDisplayContent: '',
    ...initial
  }
  let lastSetData: Record<string, any> = {}
  return {
    data,
    isRecordingStarted: false,
    isTouchActive: true,
    touchStartX: 0,
    touchStartY: 0,
    touchStartTime: Date.now(),
    longPressTimer: null as any,
    setData: vi.fn(function (this: any, patch: Record<string, any>) {
      Object.assign(this.data, patch)
      lastSetData = patch
    }),
    controller: null as any,
    _getLastSetData: () => lastSetData
  }
}

describe('IndexLogic handleLongPressTrigger — ripple 兜底', () => {
  beforeEach(() => {
    setupWxMock()
  })
  afterEach(() => {
    teardownWxMock()
    vi.restoreAllMocks()
  })

  it('A. controller.start() reject → ripple/showWaveform/isRecording/isLoading 全部归零', async () => {
    const page = createMockPage()
    page.controller = {
      start: vi.fn(async () => { throw new Error('mic permission denied') })
    }

    await IndexLogic.handleLongPressTrigger(page)

    expect(page.data.recordingActive).toBe(false)
    expect(page.data.showWaveform).toBe(false)
    expect(page.data.isRecording).toBe(false)
    expect(page.data.isLoading).toBe(false)
  })

  it('B. controller.start() resolve → 不误清 ripple（happy path）', async () => {
    const page = createMockPage()
    page.controller = {
      start: vi.fn(async () => { /* no-op */ })
    }

    await IndexLogic.handleLongPressTrigger(page)

    expect(page.data.recordingActive).toBe(true)
    expect(page.data.showWaveform).toBe(true)
    expect(page.data.isRecording).toBe(true)
    expect(page.data.isLoading).toBe(true)
  })

  it('C. onStoryInterrupted 调用后 ripple 状态被清零（防止旧 session destroy 后漏清）', async () => {
    const page = createMockPage({
      recordingActive: true,
      showWaveform: true,
      isRecording: true,
      isLoading: true
    })
    page.isRecordingStarted = false
    const callbacks = IndexLogic.getCallbackConfig(page) as any

    callbacks.onStoryInterrupted()

    expect(page.data.recordingActive).toBe(false)
    expect(page.data.showWaveform).toBe(false)
    expect(page.data.isRecording).toBe(false)
    expect(page.data.isLoading).toBe(false)
  })

  it('C2. onStoryInterrupted + isRecordingStarted=true → 跳过清除 ripple（新录音启动中）', async () => {
    const page = createMockPage({
      recordingActive: true,
      showWaveform: true,
      isRecording: true,
      isLoading: true
    })
    page.isRecordingStarted = true
    const callbacks = IndexLogic.getCallbackConfig(page) as any

    callbacks.onStoryInterrupted()

    expect(page.data.recordingActive).toBe(true)
    expect(page.data.showWaveform).toBe(true)
    expect(page.data.isRecording).toBe(true)
    expect(page.data.isLoading).toBe(true)
    expect(page.data.isPlaying).toBe(false)
    expect(page.data.currentParagraphText).toBe('')
  })
})

describe('handleLongPressTrigger 日志', () => {
  it('reject 时记录 HandleLongPressTrigger_StartFailed 含 stack', async () => {
    const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const page = createMockPage()
    page.controller = {
      start: vi.fn(async () => { throw new Error('mic permission denied') })
    }

    await IndexLogic.handleLongPressTrigger(page)

    expect(errSpy).toHaveBeenCalledWith(
      'IndexLogic',
      'HandleLongPressTrigger_StartFailed',
      expect.objectContaining({
        error: 'mic permission denied',
        stack: expect.any(String)
      })
    )
  })

  it('resolve 时记录 HandleLongPressTrigger_StartOk', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const page = createMockPage()
    page.controller = {
      start: vi.fn(async () => { /* no-op */ })
    }

    await IndexLogic.handleLongPressTrigger(page)

    expect(infoSpy).toHaveBeenCalledWith(
      'IndexLogic',
      'HandleLongPressTrigger_StartOk',
      {}
    )
  })
})

describe('handleLongPressTrigger 竞态保护 — isTouchActive 守卫', () => {
  beforeEach(() => {
    setupWxMock()
  })
  afterEach(() => {
    teardownWxMock()
    vi.restoreAllMocks()
  })

  it('E. touchend 先于 timer 触发 → isTouchActive=false → controller.start() 不被调用, ripple 保持 false', async () => {
    const page = createMockPage()
    page.isTouchActive = false
    const startSpy = vi.fn(async () => {})
    page.controller = { start: startSpy, stop: vi.fn(), cancel: vi.fn() }

    await IndexLogic.handleLongPressTrigger(page)

    expect(startSpy).not.toHaveBeenCalled()
    expect(page.data.recordingActive).toBe(false)
    expect(page.data.showWaveform).toBe(false)
    expect(page.data.isRecording).toBe(false)
    expect(page.data.isLoading).toBe(false)
    expect(page.isRecordingStarted).toBe(false)
  })

  it('F. await start() 期间 touchend → 立即 stop() + 复位 UI', async () => {
    const page = createMockPage()
    let releaseStart: () => void = () => {}
    const startPromise = new Promise<void>(resolve => { releaseStart = resolve })
    const stopSpy = vi.fn()
    page.controller = {
      start: vi.fn(() => startPromise),
      stop: stopSpy,
      cancel: vi.fn()
    }

    const triggerPromise = IndexLogic.handleLongPressTrigger(page)
    expect(page.isRecordingStarted).toBe(true)
    expect(page.data.recordingActive).toBe(true)

    page.isTouchActive = false
    releaseStart()
    await triggerPromise

    expect(stopSpy).toHaveBeenCalledTimes(1)
    expect(page.isRecordingStarted).toBe(false)
    expect(page.data.recordingActive).toBe(false)
    expect(page.data.showWaveform).toBe(false)
    expect(page.data.isRecording).toBe(false)
    expect(page.data.isLoading).toBe(false)
  })
})

describe('CacheManager.cleanStoryAudioCache — 目录不存在时静默处理', () => {
  beforeEach(() => {
    setupWxMock()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    teardownWxMock()
    vi.restoreAllMocks()
  })

  it('D. readdir 抛错（目录未创建）→ 静默处理，不抛、不 warn 空对象', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(CacheManager.cleanStoryAudioCache([])).resolves.toBeUndefined()

    expect(warnSpy).not.toHaveBeenCalled()
  })
})
