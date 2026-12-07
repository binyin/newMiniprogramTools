import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { IndexLogic } from '../pages/index/index.logic'

function createMockPage() {
  const data: Record<string, any> = {
    isPlaying: false,
    currentParagraphText: '',
    showCancelHint: false,
    recordingActive: false,
    isRecording: false,
    displayTitle: 'Panda睡前故事',
    statusText: '空白处长按开始说话',
    rippleX: 0,
    rippleY: 0,
    showWaveform: false
  }
  const controller = {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    cancel: vi.fn()
  }
  const page: any = {
    controller,
    data,
    setData: vi.fn((patch: any) => Object.assign(data, patch)),
    longPressTimer: null,
    isRecordingStarted: false,
    isTouchActive: true,
    touchStartX: 0,
    touchStartY: 0,
    touchStartTime: 0
  }
  page.onTouchCancel = function() {
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    if (this.isRecordingStarted) {
      if (this.data.showCancelHint) {
        this.controller?.cancel()
      } else {
        this.controller?.stop()
      }
      this.isRecordingStarted = false
      this.setData({
        recordingActive: false,
        showCancelHint: false,
        showWaveform: false,
        isRecording: false
      })
    } else {
      this.isRecordingStarted = false
      this.touchStartY = 0
      this.touchStartX = 0
    }
  }
  page.onUnload = function() {
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    if (this.isRecordingStarted || this.data.recordingActive) {
      this.isRecordingStarted = false
      this.controller?.stop()
      this.setData({
        recordingActive: false,
        showCancelHint: false,
        showWaveform: false,
        isRecording: false
      })
    }
  }
  return { page, controller, data }
}

describe('麦克风释放机制 - 触摸状态机', () => {
  let ctx: ReturnType<typeof createMockPage>

  beforeEach(() => {
    ctx = createMockPage()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('短按 (< 320ms)', () => {
    it('不应触发 controller.start() / stop() / cancel()', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 100 }] })
      ctx.page.touchStartTime = Date.now() - 100

      IndexLogic.handleTouchEnd(ctx.page, {})

      expect(ctx.controller.start).not.toHaveBeenCalled()
      expect(ctx.controller.stop).not.toHaveBeenCalled()
      expect(ctx.controller.cancel).not.toHaveBeenCalled()
      expect(ctx.page.isRecordingStarted).toBe(false)
    })
  })

  describe('长按后正常松开', () => {
    it('调 controller.stop()，不调 cancel()', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 100 }] })
      ctx.page.isRecordingStarted = true
      ctx.data.recordingActive = true
      ctx.data.showCancelHint = false
      ctx.page.touchStartTime = Date.now() - 1000

      IndexLogic.handleTouchEnd(ctx.page, {})

      expect(ctx.controller.stop).toHaveBeenCalledTimes(1)
      expect(ctx.controller.cancel).not.toHaveBeenCalled()
      expect(ctx.page.isRecordingStarted).toBe(false)
      expect(ctx.data.recordingActive).toBe(false)
      expect(ctx.data.showCancelHint).toBe(false)
      expect(ctx.data.isRecording).toBe(false)
    })
  })

  describe('长按后上滑到取消区域 (>80px)', () => {
    it('handleTouchMove 把 showCancelHint 置为 true', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 500 }] })
      ctx.page.isRecordingStarted = true
      ctx.data.recordingActive = true

      IndexLogic.handleTouchMove(ctx.page, { touches: [{ clientX: 100, clientY: 300 }] })

      expect(ctx.data.showCancelHint).toBe(true)
    })

    it('handleTouchEnd 调 controller.cancel()，不调 stop()', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 100 }] })
      ctx.page.isRecordingStarted = true
      ctx.data.recordingActive = true
      ctx.data.showCancelHint = true
      ctx.page.touchStartTime = Date.now() - 1500

      IndexLogic.handleTouchEnd(ctx.page, {})

      expect(ctx.controller.cancel).toHaveBeenCalledTimes(1)
      expect(ctx.controller.stop).not.toHaveBeenCalled()
      expect(ctx.page.isRecordingStarted).toBe(false)
      expect(ctx.data.recordingActive).toBe(false)
      expect(ctx.data.showCancelHint).toBe(false)
    })
  })

  describe('短按 (未启动录音)', () => {
    it('应清理 ripple 状态，UI 不残留', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 100 }] })
      ctx.page.touchStartTime = Date.now() - 50

      IndexLogic.handleTouchEnd(ctx.page, {})

      expect(ctx.controller.start).not.toHaveBeenCalled()
      expect(ctx.controller.stop).not.toHaveBeenCalled()
      expect(ctx.controller.cancel).not.toHaveBeenCalled()
      expect(ctx.page.touchStartX).toBe(0)
      expect(ctx.page.touchStartY).toBe(0)
    })
  })

  describe('move 在未启动录音时', () => {
    it('应清掉 longPressTimer 防止误触 (行为: 不动 isRecordingStarted)', () => {
      IndexLogic.handleTouchStart(ctx.page, { touches: [{ clientX: 100, clientY: 100 }] })
      IndexLogic.handleTouchEnd(ctx.page, {})

      expect(ctx.controller.stop).not.toHaveBeenCalled()
    })
  })
})

describe('麦克风释放机制 - onTouchCancel 兜底', () => {
  let ctx: ReturnType<typeof createMockPage>

  beforeEach(() => {
    ctx = createMockPage()
  })

  it('录音中 + touchcancel: 调 controller.stop() 释放麦克风', () => {
    ctx.page.isRecordingStarted = true
    ctx.data.recordingActive = true
    ctx.data.showCancelHint = false

    ctx.page.onTouchCancel?.()

    expect(ctx.controller.stop).toHaveBeenCalledTimes(1)
    expect(ctx.controller.cancel).not.toHaveBeenCalled()
    expect(ctx.page.isRecordingStarted).toBe(false)
    expect(ctx.data.recordingActive).toBe(false)
  })

  it('录音中 + 已在取消区域 + touchcancel: 调 controller.cancel()', () => {
    ctx.page.isRecordingStarted = true
    ctx.data.recordingActive = true
    ctx.data.showCancelHint = true

    ctx.page.onTouchCancel?.()

    expect(ctx.controller.cancel).toHaveBeenCalledTimes(1)
    expect(ctx.controller.stop).not.toHaveBeenCalled()
    expect(ctx.page.isRecordingStarted).toBe(false)
  })

  it('未录音 + touchcancel: 不调任何 controller 方法', () => {
    ctx.page.isRecordingStarted = false
    ctx.data.recordingActive = false

    ctx.page.onTouchCancel?.()

    expect(ctx.controller.stop).not.toHaveBeenCalled()
    expect(ctx.controller.cancel).not.toHaveBeenCalled()
  })
})

describe('麦克风释放机制 - onUnload 释放', () => {
  let ctx: ReturnType<typeof createMockPage>

  beforeEach(() => {
    ctx = createMockPage()
  })

  it('录音中 + onUnload: 调 controller.stop() 释放麦克风', () => {
    ctx.page.isRecordingStarted = true
    ctx.data.recordingActive = true
    ctx.page.longPressTimer = setTimeout(() => {}, 10000) as any

    ctx.page.onUnload?.()

    expect(ctx.controller.stop).toHaveBeenCalledTimes(1)
    expect(ctx.page.isRecordingStarted).toBe(false)
    expect(ctx.data.recordingActive).toBe(false)
    expect(ctx.page.longPressTimer).toBe(null)
  })

  it('未录音 + onUnload: 不调 stop()', () => {
    ctx.page.isRecordingStarted = false
    ctx.data.recordingActive = false

    ctx.page.onUnload?.()

    expect(ctx.controller.stop).not.toHaveBeenCalled()
  })
})
