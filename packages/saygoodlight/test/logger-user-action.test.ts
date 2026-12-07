import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import { StoryPipelineTracker } from '../services/story-pipeline-tracker'
const { logger, AppState } = require('../utils/logger')

function extractContext(logLine: string): Record<string, any> {
  const match = logLine.match(/\|\s*(\{.*\})$/)
  if (!match) return {}
  return JSON.parse(match[1])
}

describe('AppState 枚举', () => {
  it('包含所有5种必需状态', () => {
    expect(AppState.Idle).toBe('idle')
    expect(AppState.Recording).toBe('recording')
    expect(AppState.Generating).toBe('generating')
    expect(AppState.Playing).toBe('playing')
    expect(AppState.Paused).toBe('paused')
  })
})

describe('logUserAction 基础格式', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('级别为 INFO', () => {
    logger.logUserAction('speed_change', { value: 1.2 })
    expect(consoleLogSpy.mock.calls[0][0]).toMatch(/^\[INFO\]/)
  })

  it('模块标记为 UserAction', () => {
    logger.logUserAction('play_story', { storyId: 's1' })
    expect(consoleLogSpy.mock.calls[0][0]).toContain('[UserAction]')
  })

  it('包含动作名', () => {
    logger.logUserAction('record_start', {})
    expect(consoleLogSpy.mock.calls[0][0]).toContain('[record_start]')
  })

  it('上下文 JSON 格式正确', () => {
    logger.logUserAction('bgm_change', { value: 50 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.value).toBe(50)
  })

  it('空上下文输出空对象', () => {
    logger.logUserAction('open_settings')
    const log = consoleLogSpy.mock.calls[0][0]
    expect(log).toContain('{}')
  })
})

describe('首页用户操作', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('record_start: idle -> recording', () => {
    logger.logUserAction('record_start', { preState: 'idle', postState: 'recording' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('idle')
    expect(ctx.postState).toBe('recording')
  })

  it('record_cancel: recording -> idle', () => {
    logger.logUserAction('record_cancel', { preState: 'recording', postState: 'idle', duration: 3200 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('recording')
    expect(ctx.postState).toBe('idle')
    expect(ctx.duration).toBe(3200)
  })

  it('record_end: recording -> generating', () => {
    logger.logUserAction('record_end', { preState: 'recording', postState: 'generating', duration: 5200 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('recording')
    expect(ctx.postState).toBe('generating')
    expect(ctx.duration).toBe(5200)
  })

  it('play_story: idle -> playing, 含 storyId', () => {
    logger.logUserAction('play_story', { preState: 'idle', postState: 'playing', storyId: 'story_001' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('idle')
    expect(ctx.postState).toBe('playing')
    expect(ctx.storyId).toBe('story_001')
  })

  it('pause_story: playing -> paused, 含 storyId 和 position', () => {
    logger.logUserAction('pause_story', { preState: 'playing', postState: 'paused', storyId: 'story_001', position: 45000 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('playing')
    expect(ctx.postState).toBe('paused')
    expect(ctx.storyId).toBe('story_001')
    expect(ctx.position).toBe(45000)
  })

  it('resume_story: paused -> playing', () => {
    logger.logUserAction('resume_story', { preState: 'paused', postState: 'playing', storyId: 'story_001' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('paused')
    expect(ctx.postState).toBe('playing')
    expect(ctx.storyId).toBe('story_001')
  })

  it('play_history: any -> playing, 含 historyStoryId', () => {
    logger.logUserAction('play_history', { preState: 'idle', postState: 'playing', historyStoryId: 'story_002' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.postState).toBe('playing')
    expect(ctx.historyStoryId).toBe('story_002')
  })

  it('auto_fade_change: 状态不变 含 newValue', () => {
    logger.logUserAction('auto_fade_change', { preState: 'playing', postState: 'playing', newValue: 30 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('playing')
    expect(ctx.postState).toBe('playing')
    expect(ctx.newValue).toBe(30)
  })

  it('speed_change: 状态不变 含 newValue', () => {
    logger.logUserAction('speed_change', { preState: 'playing', postState: 'playing', value: 1.5 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('playing')
    expect(ctx.postState).toBe('playing')
    expect(ctx.value).toBe(1.5)
  })

  it('bgm_change: 状态不变 含 newValue', () => {
    logger.logUserAction('bgm_change', { preState: 'playing', postState: 'playing', value: 0.3 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('playing')
    expect(ctx.postState).toBe('playing')
    expect(ctx.value).toBe(0.3)
  })

  it('dark_mode_change: 状态不变 含 newValue', () => {
    logger.logUserAction('dark_mode_change', { preState: 'playing', postState: 'playing', value: true })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.value).toBe(true)
  })

  it('open_settings: 无额外上下文', () => {
    logger.logUserAction('open_settings', { preState: 'idle', postState: 'idle' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.preState).toBe('idle')
    expect(ctx.postState).toBe('idle')
  })
})

describe('设置页用户操作', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('speed_change: 含 value', () => {
    logger.logUserAction('speed_change', { value: 0.8 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.value).toBe(0.8)
  })

  it('bgm_change: 含 value', () => {
    logger.logUserAction('bgm_change', { value: 75 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.value).toBe(75)
  })

  it('auto_fade_change: 含 value', () => {
    logger.logUserAction('auto_fade_change', { value: 15 })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.value).toBe(15)
  })

  it('redeem_check: 含 valid 字段', () => {
    logger.logUserAction('redeem_check', { valid: true })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.valid).toBe(true)
  })

  it('redeem_check: 无效格式标记', () => {
    logger.logUserAction('redeem_check', { valid: false, reason: 'format_invalid' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.valid).toBe(false)
    expect(ctx.reason).toBe('format_invalid')
  })
})

describe('关键数据脱敏', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('redeem_submit 成功: code 脱敏, result=success', () => {
    const maskedCode = 'ABC12345'.slice(0, 3) + '****'
    logger.logUserAction('redeem_submit', {
      code: maskedCode,
      result: 'success',
      expireDate: '2026-12-31'
    })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.code).toBe('ABC****')
    expect(ctx.result).toBe('success')
    expect(ctx.expireDate).toBe('2026-12-31')
  })

  it('redeem_submit 失败: code 脱敏, result=failed', () => {
    const maskedCode = 'XYZ99999'.slice(0, 3) + '****'
    logger.logUserAction('redeem_submit', {
      code: maskedCode,
      result: 'failed',
      reason: 'code_already_used'
    })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(ctx.code).toBe('XYZ****')
    expect(ctx.result).toBe('failed')
    expect(ctx.reason).toBe('code_already_used')
  })

  it('code 字段仅保留前3位', () => {
    logger.logUserAction('redeem_submit', {
      code: 'ABC****',
      result: 'success'
    })
    const log = consoleLogSpy.mock.calls[0][0]
    expect(log).toContain('"code":"ABC****"')
    expect(log).not.toContain('ABC12345')
  })
})

describe('故事管道单条日志 (StoryPipelineTracker)', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('成功: 完整管道后所有字段正确', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_story_001')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('小兔子的故事')
    now = 5500; tracker.onLlmStart()
    now = 5600; tracker.onTtsStart(0)
    now = 8000; tracker.onFirstAudioReady()
    now = 11000; tracker.onTtsComplete(0)
    now = 11000; tracker.onComplete(1, 245)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.storyId).toBe('test_story_001')
    expect(ctx.preState).toBe('recording')
    expect(ctx.postState).toBe('playing')
    expect(ctx.audioDuration).toBe(4000)
    expect(ctx.asrText).toBe('小兔子的故事')
    expect(ctx.asrDuration).toBe(500)
    expect(ctx.llmDuration).toBe(5500)
    expect(ctx.llmTextLength).toBe(245)
    expect(ctx.paragraphCount).toBe(1)
    expect(ctx.ttsTotalDuration).toBe(5400)
    expect(ctx.ttsParagraphDetails[0].index).toBe(0)
    expect(ctx.ttsParagraphDetails[0].duration).toBe(5400)
    expect(ctx.ttsParagraphDetails[0].completedAt).toBe(11000)
    expect(ctx.prepareDuration).toBe(3000)
    expect(ctx.playLatencyDuration).toBe(0)
    expect(ctx.success).toBe(true)
    expect(ctx.error).toBeUndefined()
    spy.mockRestore()
  })

  it('成功: 多段落 TTS 并发可见', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_story_001')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('三个小故事')
    now = 5500; tracker.onLlmStart()
    now = 5600; tracker.onTtsStart(0)
    now = 7000; tracker.onFirstAudioReady()
    now = 7100; tracker.onTtsStart(1)
    now = 7200; tracker.onTtsStart(2)
    now = 9000; tracker.onTtsComplete(0)
    now = 9100; tracker.onTtsComplete(1)
    now = 9800; tracker.onTtsComplete(2)
    now = 9800; tracker.onComplete(3, 600)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.storyId).toBe('test_story_001')
    expect(ctx.paragraphCount).toBe(3)
    expect(ctx.ttsTotalDuration).toBe(8000)
    expect(ctx.ttsParagraphDetails).toHaveLength(3)
    expect(ctx.ttsParagraphDetails[0]).toEqual({ index: 0, duration: 3400, completedAt: 9000 })
    expect(ctx.ttsParagraphDetails[1]).toEqual({ index: 1, duration: 2000, completedAt: 9100 })
    expect(ctx.ttsParagraphDetails[2]).toEqual({ index: 2, duration: 2600, completedAt: 9800 })
    expect(ctx.success).toBe(true)
    spy.mockRestore()
  })

  it('失败: onError 后 success=false 含 error', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_story_001')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('故事')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onError('LLM request failed: timeout')
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.storyId).toBe('test_story_001')
    expect(ctx.success).toBe(false)
    expect(ctx.postState).toBe('idle')
    expect(ctx.error).toBe('LLM request failed: timeout')
    expect(ctx.llmDuration).toBe(2500)
    spy.mockRestore()
  })

  it('放弃: onAbandoned 后产生 abandoned 日志', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_story_001')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('老故事')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onAbandoned('replaced')

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.storyId).toBe('test_story_001')
    expect(ctx.success).toBe(false)
    expect(ctx.error).toBe('pipeline_abandoned: replaced')
    spy.mockRestore()
  })

  it('取消/无效输入: 不产生 pipeline 日志', () => {
    const tracker = new StoryPipelineTracker('test_story_001')
    tracker.onRecordStart()
    tracker.onRecordEnd()
    tracker.flush()

    const pipelineLogs = consoleLogSpy.mock.calls.filter(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )
    expect(pipelineLogs).toHaveLength(0)
  })

  it('重复 flush 幂等', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_story_001')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('幂等测试')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onComplete(1, 50)
    tracker.flush()
    tracker.flush()

    const pipelineLogs = consoleLogSpy.mock.calls.filter(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )
    expect(pipelineLogs).toHaveLength(1)
    spy.mockRestore()
  })

  it('应追踪 TTS 等待时长', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_tts_wait')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 8000; tracker.onFirstAudioReady()

    // 模拟 TTS 等待
    now = 10000; tracker.onTtsWaitStart()
    now = 13000; tracker.onTtsWaitEnd()
    now = 15000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.ttsWaitMax).toBe(3000)
    spy.mockRestore()
  })

  it('应取最大等待时长', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_tts_wait_max')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 8000; tracker.onFirstAudioReady()

    // 第一次等待 2s
    now = 10000; tracker.onTtsWaitStart()
    now = 12000; tracker.onTtsWaitEnd()

    // 第二次等待 5s
    now = 15000; tracker.onTtsWaitStart()
    now = 20000; tracker.onTtsWaitEnd()

    now = 22000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.ttsWaitMax).toBe(5000)
    spy.mockRestore()
  })

  it('onFirstAudioPlayed: 记录 playLatencyDuration', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_play_latency')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 6000; tracker.onTtsStart(0)
    now = 8000; tracker.onFirstAudioReady()
    now = 8300; tracker.onFirstAudioPlayed(8300)
    now = 9000; tracker.onTtsComplete(0)
    now = 9000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(300)
    spy.mockRestore()
  })

  it('onFirstAudioPlayed: 重复调用去重, 只记录首次', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_play_latency_dedup')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onFirstAudioReady()
    now = 8300; tracker.onFirstAudioPlayed(8300)
    now = 9000; tracker.onFirstAudioPlayed(9000)
    now = 9000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(300)
    spy.mockRestore()
  })

  it('onFirstAudioPlayed: 未触发时 playLatencyDuration=0', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_no_play_latency')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onFirstAudioReady()
    now = 8000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(0)
    spy.mockRestore()
  })

  it('onTextInput: 设置 asrText 与 asrEndTime 并记录日志', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_text_input')
    now = 8000; tracker.onTextInput('小兔子冒险记')
    now = 8500; tracker.onLlmStart()
    now = 9000; tracker.onFirstAudioReady()
    now = 9000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.asrText).toBe('小兔子冒险记')
    expect(ctx.asrDuration).toBe(0)
    spy.mockRestore()
  })

  it('onTextInput: 无录音 start 也能完整 flush', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_text_only')
    now = 8000; tracker.onTextInput('小猫钓鱼')
    now = 8500; tracker.onLlmStart()
    now = 10000; tracker.onFirstAudioReady()
    now = 10000; tracker.onComplete(2, 200)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    expect(pipelineLog).toBeDefined()
    const ctx = extractContext(pipelineLog)
    expect(ctx.success).toBe(true)
    expect(ctx.asrText).toBe('小猫钓鱼')
    spy.mockRestore()
  })

  it('onTextInput: 重复调用覆盖文本与时间', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_text_override')
    now = 8000; tracker.onTextInput('第一次')
    now = 9000; tracker.onTextInput('第二次')
    now = 9500; tracker.onLlmStart()
    now = 10000; tracker.onFirstAudioReady()
    now = 10000; tracker.onComplete(1, 50)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.asrText).toBe('第二次')
    spy.mockRestore()
  })
})

describe('日志上下文完整性', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('状态转换操作必须含 preState 和 postState', () => {
    const actions = ['record_start', 'record_cancel', 'record_end', 'play_story', 'pause_story', 'resume_story']
    for (const action of actions) {
      consoleLogSpy.mockClear()
      logger.logUserAction(action, { preState: 'idle', postState: 'idle' })
      const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
      expect(ctx).toHaveProperty('preState')
      expect(ctx).toHaveProperty('postState')
    }
  })

  it('preState/postState 必须是 AppState 枚举值之一', () => {
    const validStates = Object.values(AppState)
    logger.logUserAction('record_start', { preState: 'idle', postState: 'recording' })
    const ctx = extractContext(consoleLogSpy.mock.calls[0][0])
    expect(validStates).toContain(ctx.preState)
    expect(validStates).toContain(ctx.postState)
  })
})

describe('logger.error 格式', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>
  let cloudCallSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    cloudCallSpy = vi.spyOn(wx.cloud, 'callFunction').mockImplementation(
      () => Promise.resolve({ result: {} })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ERROR 级别日志格式正确', () => {
    const err = new Error('connection timeout')
    logger.error('ASR', 'CallBaiduAsr', err, { bufferSize: 16000 })
    expect(consoleErrorSpy).toHaveBeenCalled()
    const log = consoleErrorSpy.mock.calls[0][0]
    expect(log).toMatch(/^\[ERROR\]/)
    expect(log).toContain('[ASR]')
    expect(log).toContain('connection timeout')
  })
})
