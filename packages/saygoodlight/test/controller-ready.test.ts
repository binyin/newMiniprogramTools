import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  waitForControllerThenExecute,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_MAX_WAIT_MS
} from '../pages/index/controller-ready'

describe('controller-ready: controller 晚就绪 watcher', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('默认值: poll 100ms / max 10s', () => {
    expect(DEFAULT_POLL_INTERVAL_MS).toBe(100)
    expect(DEFAULT_MAX_WAIT_MS).toBe(10000)
  })

  it('page.controller 已就绪 → 立即 onReady', () => {
    const page: any = { controller: { id: 'ctrl' } }
    const onReady = vi.fn()
    const onTimeout = vi.fn()
    waitForControllerThenExecute(page, { onReady, onTimeout })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('controller 晚 250ms 就绪 → onReady 被调, waitedMs ≈ 250ms', () => {
    const page: any = { controller: null }
    const onReady = vi.fn()
    const onTimeout = vi.fn()
    waitForControllerThenExecute(page, {
      pollIntervalMs: 100,
      maxWaitMs: 10000,
      onReady,
      onTimeout
    })
    expect(onReady).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    page.controller = { id: 'late' }
    vi.advanceTimersByTime(100)
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('controller 永远不就绪 → 超时 onTimeout (regression: 旧 bug 只 warn 不重试)', () => {
    const page: any = { controller: null }
    const onReady = vi.fn()
    const onTimeout = vi.fn()
    waitForControllerThenExecute(page, {
      pollIntervalMs: 100,
      maxWaitMs: 500,
      onReady,
      onTimeout
    })
    vi.advanceTimersByTime(499)
    expect(onReady).not.toHaveBeenCalled()
    expect(onTimeout).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(onTimeout).toHaveBeenCalledWith(expect.any(Number))
    expect(onTimeout.mock.calls[0][0]).toBeGreaterThanOrEqual(500)
    expect(onReady).not.toHaveBeenCalled()
  })

  it('返回的 cancel 函数能立即清除 watcher (无 timer 泄漏)', () => {
    const page: any = { controller: null }
    const onReady = vi.fn()
    const onTimeout = vi.fn()
    const cancel = waitForControllerThenExecute(page, {
      pollIntervalMs: 100,
      maxWaitMs: 10000,
      onReady,
      onTimeout
    })
    cancel()
    page.controller = { id: 'late' }
    vi.advanceTimersByTime(5000)
    expect(onReady).not.toHaveBeenCalled()
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('getController 自定义: 用 page.app.controller 而非 page.controller', () => {
    const page: any = { controller: null, app: { controller: null } }
    const onReady = vi.fn()
    waitForControllerThenExecute(page, {
      pollIntervalMs: 100,
      maxWaitMs: 10000,
      getController: () => page.app.controller,
      onReady
    })
    expect(onReady).not.toHaveBeenCalled()
    page.app.controller = { id: 'via-app' }
    vi.advanceTimersByTime(100)
    expect(onReady).toHaveBeenCalledTimes(1)
  })
})