/**
 * R202 / Task 18：首页分享奖励领取改走 HTTP
 *
 * 锁死：
 *   - 端点 /shares/claim，payload 不再包含 action / toOpenid
 *   - 重复领取码是 -4（服务端 HTTP 409），不是旧云函数的 -2
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest'
import { setupWxMock, teardownWxMock } from './wx-mock'

let apiRequest: any
let pageConfig: any
let logger: any

beforeAll(() => {
  setupWxMock()
  ;(global as any).Page = (cfg: any) => { pageConfig = cfg }
  const httpClient = require('../services/http-client.js')
  apiRequest = vi.fn()
  httpClient.apiRequest = apiRequest
  logger = require('../utils/logger.js').logger
  // index.js 顶部解构 apiRequest，必须在加载前替换实现
  require('../pages/index/index.js')
})

beforeEach(() => {
  apiRequest.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  delete (global as any).Page
  teardownWxMock()
})

describe('pages/index/index.js _claimShareReward（HTTP）', () => {
  it('调用 /shares/claim 且 payload 不含 action / toOpenid', async () => {
    apiRequest.mockResolvedValue({ code: 0, fromAdded: 3, toAdded: 5, isNewReceiver: true })
    await pageConfig._claimShareReward({
      shareId: 'share_1',
      fromOpenid: 'from_1',
      toOpenid: 'to_1',
      prompt: '小兔子的故事',
      voiceUri: 'speech:abc',
      voiceId: 'v1'
    })

    expect(apiRequest).toHaveBeenCalledTimes(1)
    const [path, options] = apiRequest.mock.calls[0]
    expect(path).toBe('/shares/claim')
    expect(options.method).toBe('POST')
    expect(options.data).toMatchObject({
      shareId: 'share_1',
      fromOpenid: 'from_1',
      prompt: '小兔子的故事',
      voiceUri: 'speech:abc',
      voiceId: 'v1'
    })
    expect(options.data).not.toHaveProperty('toOpenid')
    expect(options.data).not.toHaveProperty('action')
  })

  it('code === -4 视为已领取（info 日志，不报错）', async () => {
    apiRequest.mockResolvedValue({ code: -4, error: '已领取' })
    const infoSpy = vi.spyOn(logger, 'info')
    const warnSpy = vi.spyOn(logger, 'warn')

    await pageConfig._claimShareReward({ shareId: 'share_1', fromOpenid: 'from_1' })

    expect(infoSpy.mock.calls.some((c: any[]) => c[1] === 'ShareRewardAlreadyClaimed')).toBe(true)
    expect(warnSpy.mock.calls.some((c: any[]) => c[1] === 'ShareRewardClaimFailed')).toBe(false)
  })

  it('其他业务失败走 warn 日志', async () => {
    apiRequest.mockResolvedValue({ code: -1, error: '参数错误' })
    const warnSpy = vi.spyOn(logger, 'warn')

    await pageConfig._claimShareReward({ shareId: 'share_1', fromOpenid: 'from_1' })

    expect(warnSpy.mock.calls.some((c: any[]) => c[1] === 'ShareRewardClaimFailed')).toBe(true)
  })
})
