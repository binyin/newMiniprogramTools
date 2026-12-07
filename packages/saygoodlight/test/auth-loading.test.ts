import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { startAuthLoadingAnimation, AUTH_LOADING_BLOCK_COUNT } from '../pages/index/auth-loading'

describe('startAuthLoadingAnimation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('exposes 8 blocks', () => {
    expect(AUTH_LOADING_BLOCK_COUNT).toBe(8)
  })

  it('emits step 0 (1 block active) on start', () => {
    const setBlocks = vi.fn()
    startAuthLoadingAnimation(setBlocks)
    expect(setBlocks).toHaveBeenCalledWith([1, 0, 0, 0, 0, 0, 0, 0])
  })

  it('advances one step every 500ms', () => {
    const setBlocks = vi.fn()
    startAuthLoadingAnimation(setBlocks)
    setBlocks.mockClear()

    vi.advanceTimersByTime(500)
    expect(setBlocks).toHaveBeenLastCalledWith([1, 1, 0, 0, 0, 0, 0, 0])

    vi.advanceTimersByTime(500)
    expect(setBlocks).toHaveBeenLastCalledWith([1, 1, 1, 0, 0, 0, 0, 0])

    vi.advanceTimersByTime(500)
    expect(setBlocks).toHaveBeenLastCalledWith([1, 1, 1, 1, 0, 0, 0, 0])
  })

  it('reaches step 7 (all 8 blocks active) after 7 ticks', () => {
    const setBlocks = vi.fn()
    startAuthLoadingAnimation(setBlocks)
    setBlocks.mockClear()
    for (let i = 0; i < 7; i++) vi.advanceTimersByTime(500)
    expect(setBlocks).toHaveBeenLastCalledWith([1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('wraps from step 7 back to step 0 (clears all blocks)', () => {
    const setBlocks = vi.fn()
    startAuthLoadingAnimation(setBlocks)
    setBlocks.mockClear()
    for (let i = 0; i < 8; i++) vi.advanceTimersByTime(500)
    expect(setBlocks).toHaveBeenLastCalledWith([1, 0, 0, 0, 0, 0, 0, 0])
  })

  it('stop function clears the interval', () => {
    const setBlocks = vi.fn()
    const stop = startAuthLoadingAnimation(setBlocks)
    setBlocks.mockClear()
    stop()
    vi.advanceTimersByTime(2000)
    expect(setBlocks).not.toHaveBeenCalled()
  })

  it('always emits arrays of exactly AUTH_LOADING_BLOCK_COUNT length', () => {
    const setBlocks = vi.fn()
    startAuthLoadingAnimation(setBlocks)
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(500)
      const last = setBlocks.mock.calls.at(-1)?.[0]
      expect(last).toHaveLength(AUTH_LOADING_BLOCK_COUNT)
    }
  })
})
