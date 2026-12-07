/**
 * 运行时暖启动分享 query 测试
 * 场景：微信 Page.onShow 不携带 options，暖启动（分享卡片再次进入）必须
 *       从 wx.getEnterOptionsSync() 取回 query，否则分享参数丢失。
 */
import { describe, it, expect, beforeEach } from 'vitest'

const { handleShow } = require('../runtime/bootstrap')
const { state } = require('../runtime/state')

describe('运行时暖启动 query', () => {
  beforeEach(() => {
    state.pendingShareQuery = undefined
  })

  it('onShow 无 options 时从 getEnterOptionsSync 取回 query', async () => {
    ;(global as any).wx.getEnterOptionsSync = () => ({ query: { promptId: 'abc123' } })

    await handleShow()

    expect(state.pendingShareQuery).toBeTruthy()
    expect(state.pendingShareQuery!.query).toContain('promptId=abc123')
  })

  it('onShow 带 options 时优先用 options 的 query', async () => {
    ;(global as any).wx.getEnterOptionsSync = () => ({ query: { promptId: 'fromEnter' } })

    await handleShow({ query: { promptId: 'fromOptions' } })

    expect(state.pendingShareQuery!.query).toContain('promptId=fromOptions')
  })

  it('既无 options 也无进入参数时不写 pendingShareQuery', async () => {
    ;(global as any).wx.getEnterOptionsSync = () => ({})

    await handleShow()

    expect(state.pendingShareQuery).toBeFalsy()
  })

  it('getEnterOptionsSync 抛异常时不阻断暖启动', async () => {
    ;(global as any).wx.getEnterOptionsSync = () => {
      throw new Error('boom')
    }

    await expect(handleShow()).resolves.toBeUndefined()
    expect(state.pendingShareQuery).toBeFalsy()
  })
})
