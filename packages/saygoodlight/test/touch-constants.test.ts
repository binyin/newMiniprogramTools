import { describe, it, expect } from 'vitest'
import { IndexLogic, TOUCH_CONSTANTS } from '../pages/index/index.logic'

describe('TOUCH_CONSTANTS', () => {
  it('LONG_PRESS_DURATION_MS = 320 (锁定现有阈值)', () => {
    expect(TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS).toBe(320)
  })

  it('SHORT_PRESS_MAX_MS > LONG_PRESS_DURATION_MS (短按边界要长于长按阈值)', () => {
    expect(TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS).toBeGreaterThan(
      TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS
    )
  })

  it('CANCEL_THRESHOLD_PX 为正整数', () => {
    expect(TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX).toBeGreaterThan(0)
    expect(Number.isInteger(TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX)).toBe(true)
  })

  it('IndexLogic.TOUCH_CONSTANTS 同样可访问 (锁死 .js 端 IndexLogic.TOUCH_CONSTANTS.X 调用契约)', () => {
    expect(IndexLogic.TOUCH_CONSTANTS).toBeDefined()
    expect(IndexLogic.TOUCH_CONSTANTS).toBe(TOUCH_CONSTANTS)
    expect(IndexLogic.TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS).toBe(320)
    expect(IndexLogic.TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS).toBe(400)
    expect(IndexLogic.TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX).toBe(80)
  })
})