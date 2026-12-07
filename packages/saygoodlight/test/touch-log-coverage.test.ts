import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { IndexLogic } from '../pages/index/index.logic'
const { logger } = require('../utils/logger')

function createMockPage(initial: Partial<any> = {}) {
  const data: Record<string, any> = {
    isPlaying: false,
    currentParagraphText: '',
    showCancelHint: false,
    recordingActive: false,
    isRecording: false,
    isLoading: false,
    displayTitle: 'Panda睡前故事',
    statusText: '',
    rippleX: 0,
    rippleY: 0,
    showWaveform: false,
    ...initial
  }
  const controller = {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    cancel: vi.fn()
  }
  return {
    data,
    controller,
    setData: vi.fn((patch: any) => Object.assign(data, patch)),
    longPressTimer: null,
    isRecordingStarted: false,
    isTouchActive: true,
    touchStartX: 0,
    touchStartY: 0,
    touchStartTime: 0
  } as any
}

describe('touch outcome 业务路径', () => {
  let infoSpy: any
  let errorSpy: any
  let warnSpy: any

  beforeEach(() => {
    infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
    warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('handleTouchStartOutcome', () => {
    it('不输出 info 日志, 但 ripple 与 touchStart* 状态正确', () => {
      const page = createMockPage()
      IndexLogic.handleTouchStartOutcome(page, { touches: [{ clientX: 50, clientY: 60 }] })

      const startCalls = infoSpy.mock.calls.filter((c: any[]) => c[1] === 'TouchStart')
      expect(startCalls.length).toBe(0)
      expect(page.data.rippleX).toBe(50)
      expect(page.data.rippleY).toBe(60)
      expect(page.touchStartX).toBe(50)
      expect(page.touchStartY).toBe(60)
      expect(page.isRecordingStarted).toBe(false)
      expect(typeof page.touchStartTime).toBe('number')
    })
  })

  describe('handleTouchMoveOutcome', () => {
    it('未启动录音 → 不输出 info 日志 + 清 longPressTimer + 更新 ripple', () => {
      const page = createMockPage()
      page.touchStartX = 100
      page.touchStartY = 500
      page.longPressTimer = setTimeout(() => {}, 10000) as any

      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 480 }] })

      const moveCalls = infoSpy.mock.calls.filter(
        (c: any[]) => c[1] === 'TouchMove' || c[1] === 'TouchMoveBeforeTrigger'
      )
      expect(moveCalls.length).toBe(0)
      expect(page.longPressTimer).toBeNull()
      expect(page.data.rippleX).toBe(100)
      expect(page.data.rippleY).toBe(480)
    })

    it('已录音 + 上滑 > 80px → 切到 showCancelHint, 不输出 info', () => {
      const page = createMockPage()
      page.touchStartX = 100
      page.touchStartY = 500
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 300 }] })

      expect(page.data.showCancelHint).toBe(true)
      const moveCalls = infoSpy.mock.calls.filter(
        (c: any[]) => c[1] === 'TouchMove' || c[1] === 'TouchMoveBeforeTrigger'
      )
      expect(moveCalls.length).toBe(0)
    })
  })

  describe('handleTouchEndOutcome', () => {
    it('短按(< SHORT_PRESS_MAX_MS) → 不输出 info 日志, 状态正确', () => {
      const page = createMockPage()
      page.touchStartTime = Date.now() - 100

      IndexLogic.handleTouchEndOutcome(page, {})

      const shortCalls = infoSpy.mock.calls.filter((c: any[]) => c[1] === 'TouchEndShortPress')
      expect(shortCalls.length).toBe(0)
      expect(page.controller.stop).not.toHaveBeenCalled()
      expect(page.controller.cancel).not.toHaveBeenCalled()
    })

    it('已录音 + 普通松手 → 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = false
      page.touchStartTime = Date.now() - 1500

      IndexLogic.handleTouchEndOutcome(page, {})

      expect(page.controller.stop).toHaveBeenCalledTimes(1)
      expect(page.controller.cancel).not.toHaveBeenCalled()
    })

    it('已录音 + 取消区松手 → 调 cancel()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = true
      page.touchStartTime = Date.now() - 1500

      IndexLogic.handleTouchEndOutcome(page, {})

      expect(page.controller.cancel).toHaveBeenCalledTimes(1)
      expect(page.controller.stop).not.toHaveBeenCalled()
    })
  })

  describe('handleTouchCancelOutcome', () => {
    it('录音中 + 普通 → TouchCancelOutcome(stop) + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = false

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancelOutcome',
        expect.objectContaining({ outcome: 'stop', wasRecording: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('录音中 + 已在取消区 → TouchCancelOutcome(cancel) + 调 cancel()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = true

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancelOutcome',
        expect.objectContaining({ outcome: 'cancel', wasRecording: true })
      )
      expect(page.controller.cancel).toHaveBeenCalledTimes(1)
    })

    it('未录音 → TouchCancel(wasRecording=false) + 不调 controller', () => {
      const page = createMockPage()

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancel',
        { wasRecording: false }
      )
      expect(page.controller.stop).not.toHaveBeenCalled()
      expect(page.controller.cancel).not.toHaveBeenCalled()
    })
  })

  describe('handleTouchCleanupOutcome', () => {
    it('录音中 onHide → RecordingCleanupOnHide + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchCleanupOutcome(page, 'hide')

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'RecordingCleanupOnHide',
        expect.objectContaining({ isRecordingStarted: true, recordingActive: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('录音中 onUnload → RecordingCleanupOnUnload + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchCleanupOutcome(page, 'unload')

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'RecordingCleanupOnUnload',
        expect.objectContaining({ isRecordingStarted: true, recordingActive: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('未录音 → 不调 controller 也不输出 cleanup 日志', () => {
      const page = createMockPage()

      IndexLogic.handleTouchCleanupOutcome(page, 'hide')

      expect(page.controller.stop).not.toHaveBeenCalled()
      const cleanupCalls = infoSpy.mock.calls.filter(
        (c: any[]) => c[1] === 'RecordingCleanupOnHide' || c[1] === 'RecordingCleanupOnUnload'
      )
      expect(cleanupCalls.length).toBe(0)
    })
  })
})
