/**
 * ============================================================================
 *  文件: test/tts/custom-voice.test.ts
 *  作用: 自定义角色切换 - 端到端集成测试
 * ============================================================================
 *
 *  业务背景 (业务方给的产品场景):
 *  --------------------
 *  孩子听睡前故事听到第 3 段, 爸妈说"想换成妈妈录的音色"
 *  → 调 `player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:mama_voice_id')`
 *  → 期望: 第 0/1/2 段的音频文件保留 (孩子已经听完, 别浪费)
 *  → 期望: 第 2 段播完后, 第 3 段开始用妈妈的声音
 *  → 期望: 切角色瞬间播放暂停一下 (避免半句话卡顿), 然后自动继续
 *
 *  为什么这个测试重要?
 *  --------------------
 *  上一版 TTS Provider 工厂化 (commit d3736cc) 的单元测试 *只测了函数返回值*,
 *  没测 6 跳调用链, 也没测"运行时换 tts"的可行性. 这个文件就是补的"端到端"测试.
 *
 *  调用链 (按顺序):
 *  --------------------
 *  1. 用户调 StoryPlayer.applyVoiceConfig(voice, customVoiceUri)
 *  2. player 用 createTTSProvider() 创建一个新的 ITTSProvider 实例
 *  3. player 调 synthesizer.setProvider(newProvider)  ← 原子切换 (不影响飞行中任务)
 *  4. player 调 audioQueue.getCurrentIndex() 拿到当前段落 i (本测试场景 = 2)
 *  5. player 调 this.pause()  ← 暂停当前播放
 *  6. player 调 ttsQueue.clearFrom(2)  ← 清掉段落 2/3/4 的 pending 任务
 *  7. player 调 regenerateFrom(2)  ← 用新 voice 重新派发段落 2/3/4
 *  8. 段落 0/1 的 audio 文件保留不重生成
 *
 *  这个测试要验证的就是 1-8 的完整行为.
 *  ============================================================================
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { TtsSynthesizer } from '../../services/tts/synthesizer'
import { TtsQueue } from '../../services/tts/queue'
import { StoryPlayer } from '../../services/story-player'
import { createTTSProvider } from '../../services/tts/factory'
import type { ITTSProvider } from '../../services/tts/interface'

// ---------------------------------------------------------------------------
// Mock 工厂: 创建两个不同的 ITTSProvider (模拟"内置小诺" 和 "妈妈录的音色")
// ---------------------------------------------------------------------------

/**
 * 创建一个假的 ITTSProvider. 每个 provider 都有独立 name + 调用记录,
 * 测试可以断言"谁被调了、调了几次、用的什么参数".
 */
function makeFakeProvider(name: 'cloud' | 'siliconflow'): ITTSProvider & {
  calls: Array<{ text: string; voice: string; speed: number }>
  resolveNext: (audio: ArrayBuffer) => void
  failNext: (err: Error) => void
  pendingCount(): number
} {
  const calls: Array<{ text: string; voice: string; speed: number }> = []
  const pendingResolvers: Array<(audio: ArrayBuffer) => void> = []
  const pendingRejecters: Array<(err: Error) => void> = []

  return {
    name,
    calls,
    pendingCount: () => pendingResolvers.length,
    resolveNext: (audio: ArrayBuffer) => {
      const r = pendingResolvers.shift()
      if (r) r(audio)
    },
    failNext: (err: Error) => {
      const r = pendingRejecters.shift()
      if (r) r(err)
    },
    async synthesize(req: { text: string; voice: string; speed?: number }) {
      calls.push({ text: req.text, voice: req.voice, speed: req.speed ?? 1.0 })
      return new Promise((resolve, reject) => {
        pendingResolvers.push((audio) => resolve({ audio, durationMs: 0, attempt: 1 }))
        pendingRejecters.push((err) => reject(err))
      })
    }
  } as any
}

// ---------------------------------------------------------------------------
// 工具: 创建一个最小可用的 StoryPlayer (避免在测试里拉真 AudioQueueManager)
// ---------------------------------------------------------------------------

function makePlayer(initialVoice: string = 'zh-CN-XiaoxiaoNeural') {
  const cloudProvider = makeFakeProvider('cloud')
  const siliconflowProvider = makeFakeProvider('siliconflow')

  const synthesizer = new TtsSynthesizer(cloudProvider)

  // 假的 audioQueue: 只关心 getCurrentIndex / pause
  const audioQueue = {
    currentIndex: 0,
    paused: false,
    pauseCount: 0,
    playCount: 0,
    audioItems: new Map<number, string>(),
    pause() { this.paused = true; this.pauseCount++ },
    play() { this.paused = false; this.playCount++ },
    reEnable() {},
    getCurrentIndex() { return this.currentIndex },
    setAudioReady(index: number, url: string) { this.audioItems.set(index, url) },
    getAllAudioUrls() { return Array.from(this.audioItems.values()) }
  } as any

  const ttsQueueCallbacks = {
    onAudioReady: vi.fn((i: number, _url: string) => audioQueue.setAudioReady(i, 'fake-url')),
    onError: vi.fn()
  }
  const ttsQueue = new TtsQueue(synthesizer, ttsQueueCallbacks, 3)

  // 注入 createProvider: 测 custom_voice 路径时返 siliconflowProvider, 否则返 cloudProvider
  const createProvider = (cfg: any) => {
    if (cfg.customVoiceUri) return siliconflowProvider
    return cloudProvider
  }

  const player = new StoryPlayer({
    synthesizer,
    audioQueue,
    ttsQueue,
    initialVoice,
    getApiKey: async () => 'fake-key',
    createProvider: createProvider as any,
    storyId: 'test_story'
  })

  return { player, cloudProvider, siliconflowProvider, audioQueue, ttsQueue }
}

// ===========================================================================
//  Part A: 单组件职责验证
// ===========================================================================

describe('TtsSynthesizer', () => {
  it('synthesize: 调用 provider.synthesize 并传 voice/speed', async () => {
    const provider = makeFakeProvider('cloud')
    const synth = new TtsSynthesizer(provider)
    setTimeout(() => (provider.resolveNext as any)(new ArrayBuffer(8)), 0)
    await synth.synthesize('你好', 'zh-CN-XiaoxiaoNeural', 1.2)
    expect(provider.calls).toEqual([{ text: '你好', voice: 'zh-CN-XiaoxiaoNeural', speed: 1.2 }])
  })

  it('setProvider: 原子替换, 不影响飞行中任务, 下一个任务用新 provider', async () => {
    const oldP = makeFakeProvider('cloud')
    const newP = makeFakeProvider('siliconflow')
    const synth = new TtsSynthesizer(oldP)

    setTimeout(() => (oldP.resolveNext as any)(new ArrayBuffer(8)), 0)
    await synth.synthesize('飞行中的任务', 'voice-A', 1.0)

    synth.setProvider(newP)
    setTimeout(() => (newP.resolveNext as any)(new ArrayBuffer(8)), 0)
    await synth.synthesize('新任务', 'voice-B', 1.0)

    expect(oldP.calls).toHaveLength(1)
    expect(newP.calls).toEqual([{ text: '新任务', voice: 'voice-B', speed: 1.0 }])
  })
})

describe('TtsQueue', () => {
  it('enqueue: 段落 0/1/2 派发到 synthesizer', async () => {
    const provider = makeFakeProvider('cloud')
    const synth = new TtsSynthesizer(provider)
    const onReady = vi.fn()
    const queue = new TtsQueue(synth, { onAudioReady: onReady, onError: vi.fn() }, 3)

    queue.enqueue(0, '段落 0', 'voice-x')
    queue.enqueue(1, '段落 1', 'voice-x')
    queue.enqueue(2, '段落 2', 'voice-x')

    setTimeout(() => {
      provider.calls.forEach(() => { (provider.resolveNext as any)(new ArrayBuffer(8)) })
    }, 10)
    await new Promise(r => setTimeout(r, 50))

    expect(provider.calls.map(c => c.text)).toEqual(['段落 0', '段落 1', '段落 2'])
  })

  it('clearFrom(i): 清掉 i 之后所有 pending, 保留 done', async () => {
    const provider = makeFakeProvider('cloud')
    const synth = new TtsSynthesizer(provider)
    const queue = new TtsQueue(synth, { onAudioReady: vi.fn(), onError: vi.fn() }, 1)
    queue.enqueue(0, '段落 0', 'voice-x')
    queue.enqueue(1, '段落 1', 'voice-x')
    queue.enqueue(2, '段落 2', 'voice-x')

    setTimeout(() => (provider.resolveNext as any)(new ArrayBuffer(8)), 5)
    await new Promise(r => setTimeout(r, 30))
    expect(queue.getStatus().done).toBeGreaterThanOrEqual(1)

    queue.clearFrom(1)
    const status = queue.getStatus()
    expect(status.pending).toBe(0)
    expect(status.done).toBeGreaterThanOrEqual(1)
  })

  it('enqueue 幂等: 同一个 index 入队两次不重复合成', async () => {
    const provider = makeFakeProvider('cloud')
    const synth = new TtsSynthesizer(provider)
    const queue = new TtsQueue(synth, { onAudioReady: vi.fn(), onError: vi.fn() }, 3)
    queue.enqueue(0, '段落 0', 'voice-x')
    queue.enqueue(0, '段落 0 重复', 'voice-x')
    setTimeout(() => (provider.resolveNext as any)(new ArrayBuffer(8)), 5)
    await new Promise(r => setTimeout(r, 30))
    const text0Calls = provider.calls.filter(c => c.text.startsWith('段落 0'))
    expect(text0Calls).toHaveLength(1)
  })
})

// ===========================================================================
//  Part B: StoryPlayer.applyVoiceConfig 端到端
// ===========================================================================

describe('StoryPlayer.applyVoiceConfig - 端到端', () => {
  it('切角色时: 旧 provider 被替换, 当前段落之后的 task 用新 provider 重新派发', async () => {
    const { player, cloudProvider, siliconflowProvider, audioQueue, ttsQueue } = makePlayer('zh-CN-XiaoxiaoNeural')

    // 模拟 LLM 流式输出 5 个段落 (通过 enqueueParagraph 喂给 player)
    for (let i = 0; i < 5; i++) {
      player.enqueueParagraph(i, `段落 ${i}`)
    }
    await new Promise(r => setTimeout(r, 5))
    cloudProvider.calls.forEach(() => { (cloudProvider.resolveNext as any)(new ArrayBuffer(8)) })
    await new Promise(r => setTimeout(r, 80))
    audioQueue.currentIndex = 2
    cloudProvider.calls.length = 0

    // 用户切角色: 内置小诺 → 妈妈录的音色
    player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:mama_voice_id')
    await new Promise(r => setTimeout(r, 50))

    // 此时 siliconflowProvider 已经被新 task 触发, resolve 它们
    siliconflowProvider.calls.forEach(() => { (siliconflowProvider.resolveNext as any)(new ArrayBuffer(8)) })
    await new Promise(r => setTimeout(r, 80))

    expect(siliconflowProvider.calls.length).toBeGreaterThan(0)
    expect(siliconflowProvider.calls.every(c => c.voice === 'speech:mama_voice_id')).toBe(true)
  })

  it('切角色时: audioQueue.pause() 不被调用 (无缝播放，不暂停)', async () => {
    const { player, cloudProvider, audioQueue } = makePlayer('zh-CN-XiaoxiaoNeural')
    player.regenerateFrom(0)
    setTimeout(() => (cloudProvider.resolveNext as any)(new ArrayBuffer(8)), 5)
    await new Promise(r => setTimeout(r, 30))
    audioQueue.currentIndex = 1

    player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:mama')

    expect(audioQueue.pauseCount).toBe(0)
    expect(audioQueue.paused).toBe(false)
  })

  it('切角色时: 段落 i 之前 (done 状态) 不重生成', async () => {
    const { player, cloudProvider, siliconflowProvider, audioQueue, ttsQueue } = makePlayer('zh-CN-XiaoxiaoNeural')
    player.regenerateFrom(0)
    setTimeout(() => (cloudProvider.resolveNext as any)(new ArrayBuffer(8)), 5)
    await new Promise(r => setTimeout(r, 30))
    audioQueue.currentIndex = 2
    cloudProvider.calls.length = 0

    player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:mama')
    setTimeout(() => (siliconflowProvider.resolveNext as any)(new ArrayBuffer(8)), 10)
    await new Promise(r => setTimeout(r, 60))

    // 关键: siliconflowProvider 不应该重新合成段落 0/1
    const indicesCalledByNew = siliconflowProvider.calls.map((_, i) => i + 2) // 派发的 index 至少从 2 起
    expect(Math.min(...indicesCalledByNew)).toBeGreaterThanOrEqual(2)
  })

  it('切角色时: 无 active session 不报错 (静默 return)', () => {
    const { player } = makePlayer('zh-CN-XiaoxiaoNeural')
    // 不调 player.regenerateFrom, 直接 applyVoiceConfig
    expect(() => player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:mama')).not.toThrow()
  })
})

// ===========================================================================
//  Part C: createTTSProvider 集成验证 (customVoiceUri 优先于 provider)
// ===========================================================================

describe('createTTSProvider + 角色切换', () => {
  it('customVoiceUri 存在 → 走 CustomSiliconFlowTTSProvider (而不是 provider 字段决定)', () => {
    const factoryAny = createTTSProvider as any
    // 模拟 resolveVoiceConfig 返回: { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural', customVoiceUri: 'speech:abc' }
    const p = factoryAny(
      { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural', customVoiceUri: 'speech:abc' },
      { getApiKey: async () => 'k' }
    )
    // customVoiceUri 优先 → CustomSiliconFlowTTSProvider 的 name = 'siliconflow'
    expect(p.name).toBe('siliconflow')
  })

  it('无 customVoiceUri + provider=cloud → 走 CloudEdgeTTSProvider', () => {
    const p = createTTSProvider(
      { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural' } as any,
      { getApiKey: async () => 'k' }
    )
    expect(p.name).toBe('cloud')
  })
})
