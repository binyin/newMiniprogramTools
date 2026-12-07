import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { startAuthSuccessFlash, AUTH_SUCCESS_DURATION_MS, AUTH_SUCCESS_TEXT } from '../pages/index/auth-success'

function createPage() {
  const data: any = { statusText: '' }
  return {
    data,
    setData(d: any) { Object.assign(data, d) }
  }
}

function currentText(page: any): string {
  return page.data.statusText
}

describe('startAuthSuccessFlash', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses default 1000ms duration', () => {
    expect(AUTH_SUCCESS_DURATION_MS).toBe(1000)
  })

  it('exposes the success text', () => {
    expect(AUTH_SUCCESS_TEXT).toBe('登录成功')
  })

  it('immediately sets statusText to "登录成功"', () => {
    const page = createPage()
    startAuthSuccessFlash(page)
    expect(currentText(page)).toBe('登录成功')
  })

  it('clears statusText after duration if still "登录成功"', () => {
    const page = createPage()
    startAuthSuccessFlash(page, 1000)
    vi.advanceTimersByTime(999)
    expect(currentText(page)).toBe('登录成功')
    vi.advanceTimersByTime(1)
    expect(currentText(page)).toBe('')
  })

  it('does not clear statusText if overwritten before timer fires', () => {
    const page = createPage()
    startAuthSuccessFlash(page, 1000)
    page.setData({ statusText: '正在聆听...' })
    vi.advanceTimersByTime(1000)
    expect(currentText(page)).toBe('正在聆听...')
  })

  it('stop function cancels pending timer', () => {
    const page = createPage()
    const stop = startAuthSuccessFlash(page, 1000)
    vi.advanceTimersByTime(500)
    stop()
    vi.advanceTimersByTime(2000)
    expect(currentText(page)).toBe('登录成功')
  })

  it('calling start twice cancels the prior timer', () => {
    const page = createPage()
    startAuthSuccessFlash(page, 1000)
    vi.advanceTimersByTime(500)
    startAuthSuccessFlash(page, 1000)
    vi.advanceTimersByTime(1000)
    expect(currentText(page)).toBe('')
  })
})
