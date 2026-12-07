# TTS 三件套重构 + 角色热切换设计

日期：2026-06-21
作者：AI（修复阶段）
状态：草案 V2，待审核

## 0. 背景

上一轮 TTS Provider 工厂化（commit `d3736cc`）后，单元测试只测了 `resolveVoiceConfig` 函数返回值，**没测 6 跳端到端调用链**。其中一个测试（`session-manager.test.ts:221-227`）**测试名声称验证"custom 角色 + URI 存在 → siliconflow"**，但因为没 mock `getVoiceUriByRoleId` 返真 URI，**实际测的是 fallback 路径**。

更根本的问题：用户质问"为什么设计有'改不动'的地方"——根因是 `TtsService` 是 **fat class**，把队列/状态/配置/provider/刷新职责全堆一起，外部想"换 tts"时无法原子完成（队列状态会丢、provider 不会重建）。

## 1. 目标

按职责边界把 `TtsService` 拆成三件套：
- `TTSSynthesizer` —— "给我 text+voice, 给我 audio"，**含可热替换的 `setProvider(p)` 接口**
- `TTSQueue` —— "段落 → synthesizer 合成"，**只管任务，不管配置**
- `StoryPlayer` —— "TTSQueue + AudioQueue" 编排，**暴露 `regenerateFrom(index)`**

角色切换语义（用户确认）：
- 记录当前播放段落 `i`
- 暂停播放
- `StoryPlayer.regenerateFrom(i)`：清 `i` 之后所有 task + 用新 voice 重新派发
- `i` 之前的 audio 文件保留，不重生成

## 2. 三件套设计

### 2.1 TTSSynthesizer（`services/tts/synthesizer.ts`）

**职责**：单次合成调用 + 可热替换 provider

```ts
export interface ITtsSynthesizer {
  synthesize(text: string, voice: string, speed?: number): Promise<ArrayBuffer>
  setProvider(p: ITTSProvider): void   // 原子切换, 不影响队列
  getProviderName(): string
}

export class TtsSynthesizer implements ITtsSynthesizer {
  constructor(private provider: ITTSProvider) {}

  async synthesize(text, voice, speed = 1.0) {
    return this.provider.synthesize({ text, voice, speed })
  }

  setProvider(p: ITTSProvider) {
    logger.info('TTSSynthesizer', 'SetProvider', {
      oldProvider: this.provider.getName?.() ?? 'unknown',
      newProvider: p.getName?.() ?? 'unknown'
    })
    this.provider = p
  }

  getProviderName() {
    return this.provider.getName?.() ?? 'unknown'
  }
}
```

**关键**：`setProvider` 是**原子**的，不破坏任何队列/状态。队列里的 task 正在用的 provider 不会被换掉，但**下一个** task 会用新 provider。

### 2.2 TTSQueue（`services/tts/queue.ts`）

**职责**：把"段落 i 合成"任务派给 Synthesizer，**不管配置**

```ts
export interface TtsQueueItem {
  index: number
  text: string
  status: 'pending' | 'converting' | 'done' | 'error'
  audioUrl?: string
}

export interface ITtsQueue {
  enqueue(index: number, text: string): void
  enqueueMany(items: { index: number; text: string }[]): void
  clearFrom(index: number): void          // 关键: 清掉 i 及之后所有未完成 task
  setConcurrency(n: number): void
  getStatus(): { pending: number; converting: number; done: number }
  getAllAudioUrls(): string[]
}

export class TtsQueue implements ITtsQueue {
  private items: Map<number, TtsQueueItem> = new Map()
  private runningCount = 0
  private maxConcurrent = 3

  constructor(
    private synthesizer: ITtsSynthesizer,
    private callbacks: TtsQueueCallbacks
  ) {}

  enqueue(index, text) {
    if (this.items.has(index)) return  // 幂等
    this.items.set(index, { index, text, status: 'pending' })
    this.tick()
  }

  clearFrom(index) {
    for (const [i, item] of this.items) {
      if (i >= index && (item.status === 'pending' || item.status === 'converting')) {
        this.items.delete(i)
      }
    }
    // done 的不动, 保留 i 之前的 audio
  }

  private async tick() {
    if (this.runningCount >= this.maxConcurrent) return
    const next = [...this.items.values()].find(i => i.status === 'pending')
    if (!next) return
    next.status = 'converting'
    this.runningCount++
    try {
      const audio = await this.synthesizer.synthesize(next.text, /* voice 由 StoryPlayer 注入 */)
      next.audioUrl = saveAudioBuffer(audio, next.index)
      next.status = 'done'
      this.callbacks.onAudioReady?.(next.index, next.audioUrl)
    } catch (e) {
      next.status = 'error'
      this.callbacks.onError?.(next.index, e)
    } finally {
      this.runningCount--
      this.tick()
    }
  }
}
```

**注意**：Synthesizer 的 `synthesize` 第二个参数是 `voice`，但 TTSQueue 不管 voice 是什么。**voice 由 StoryPlayer 在调 `enqueue` 前算好**（因为 voice 跟"当前选的角色"挂钩，而角色是 StorySession/StoryPlayer 的状态）。

所以 `enqueue` 的签名可能要改成 `enqueue(index, text, voice)`，让 StoryPlayer 注入 voice。这样 TTSQueue 才真正"不管配置"。

### 2.3 StoryPlayer（`services/story-player.ts`）

**职责**：组合 TTSQueue + AudioQueue，**对外暴露 `regenerateFrom(index)`**

```ts
export class StoryPlayer {
  private synthesizer: ITtsSynthesizer
  private ttsQueue: TtsQueue
  private audioQueue: AudioQueueManager
  private voiceConfig: { voice: string; customVoiceUri?: string; provider: string }

  constructor(deps: { synthesizer, audioQueue, initialVoice, ttsQueueCallbacks }) { ... }

  // 关键 API
  applyVoiceConfig(voice: string, customVoiceUri?: string): void {
    const newProvider = createTTSProvider({ ...this.voiceConfig, voice, customVoiceUri }, apiKeyCtx)
    this.synthesizer.setProvider(newProvider)  // 原子切 provider
    this.voiceConfig = { voice, customVoiceUri, provider: newProvider.getName() }
    const i = this.audioQueue.getCurrentIndex()  // 记录当前段落
    this.pause()
    this.ttsQueue.clearFrom(i)  // 清 i 之后
    this.regenerateFrom(i)      // 重新派发 i 起的所有段落
  }

  regenerateFrom(index: number) {
    const texts = this.getParagraphsFromIndex(index)
    for (const { idx, text } of texts) {
      this.ttsQueue.enqueue(idx, text, this.voiceConfig.customVoiceUri || this.voiceConfig.voice)
    }
  }

  // 播放控制
  play() / pause() / resume() / destroy()
}
```

**关键**：`applyVoiceConfig` 一次完成：原子切 provider + 暂停 + 清队列 + 重新派发。所有副作用在一次调用内闭环。

## 3. 文件改动清单

| 文件 | 改动类型 | 说明 |
|---|---|---|
| `services/tts/synthesizer.ts` | 新建 | ITtsSynthesizer + TtsSynthesizer |
| `services/tts/queue.ts` | 新建 | ITtsQueue + TtsQueue |
| `services/story-player.ts` | 新建 | StoryPlayer 组合三件套 |
| `services/tts.service.ts` | **改写为薄 facade** | 只透调到 StoryPlayer（保持向后兼容） |
| `services/story-session.ts` | 改 | 内部用 StoryPlayer 替代 TtsService + audioManager 直调 |
| `services/session-manager.ts` | 改 | 删旧的 `applyVoiceConfig` 设计（StoryPlayer 已暴露），加调 `activeSession.player.applyVoiceConfig(v, uri)` |
| `services/voice-role.config.ts` | 改 | 加 `DEFAULT_VOICE_ID` |
| `services/voice-role.config.ts` | **删 `getVoiceById` 死代码** | 没人调 |
| `test/tts/synthesizer.test.ts` | 新建 | 测 setProvider 原子性 + synthesize |
| `test/tts/queue.test.ts` | 新建 | 测 enqueue/clearFrom/并发 |
| `test/tts/custom-voice.test.ts` | 新建 | **端到端**：切角色 = 换 provider + 从 i 重派发（小白友好注释） |
| `test/story-player.test.ts` | 新建 | 测 applyVoiceConfig / regenerateFrom / play 控制 |
| `test/session-manager.test.ts` | 改 | 删撒谎 4 个测试 + 改 1 个新测试测 activeSession.player.applyVoiceConfig |
| `services/story-session.ts` | 改 | 替换硬编码 'zh-CN-XiaoxiaoNeural' |
| `services/tts.service.ts` | 改 | 替换硬编码默认值 |

## 4. 测试设计（先写测试3 驱动实现）

### 4.1 `test/tts/custom-voice.test.ts` - 端到端核心测试

**小白友好注释目标**：让不懂代码的人能顺着注释看懂"切角色发生了什么"。

```ts
/**
 * 这个文件测什么？
 * 测"用户在播放中切换角色，立刻用新角色的声音重新生成当前段落之后的 TTS"
 * 
 * 真实场景：小孩听睡前故事听到一半，爸妈想把声音从"小诺"换成"妈妈录的音色"
 * 期望：当前段落播完后，下一段开始就用新音色（不重新播当前段）
 * 
 * 链路（按顺序）：
 * 1. 用户调 player.applyVoiceConfig('zh-CN-XiaoxiaoNeural', 'speech:abc')
 * 2. player 内部用 createTTSProvider() 创建一个新 TTSProvider 实例
 * 3. player 调 synthesizer.setProvider(newProvider)  ← 原子切换
 * 4. player 调 audioQueue.getCurrentIndex() 拿到 i = 2
 * 5. player 调 this.pause()  ← 暂停
 * 6. player 调 ttsQueue.clearFrom(2)  ← 清掉段落 2、3、4 的 task
 * 7. player 调 regenerateFrom(2)  ← 重新派发段落 2、3、4
 * 8. 段落 0、1 的 audio 文件保留不重生成
 */
```

具体测试用例：

| # | 场景 | 断言 |
|---|---|---|
| 1 | 初始内置角色小诺 → 切自定义音色 | 旧 provider 被 setProvider 替换；段落 2-4 用新 provider；段落 0-1 audio 保留 |
| 2 | 切角色时 TTSQueue.clearFrom(i) 真的清掉 | 段落 i 之后所有 pending 任务从 queue 消失，done 不动 |
| 3 | 切角色后第一个 task 用的是新 provider | mock 两个 provider，断言第二个 provider.synthesize 被调 |
| 4 | 切换时如果段落 i 正在 converting，task 不会被新派发的同名 task 覆盖 | enqueue 幂等 |
| 5 | 切换时无 active session 不报错 | 静默 return |

### 4.2 删 `test/session-manager.test.ts:197-228`

旧的 4 个 resolveVoiceConfig 测试，留 1 个最朴素的（xiaoxiao → cloud）当冒烟，删 3 个撒谎的。

### 4.3 删 `getVoiceById` 死函数

```bash
git grep getVoiceById  # 确认 0 调用方后删
```

## 5. 风险

- **TtsService → StoryPlayer 重构**可能影响现有 4 个测试 (`test/tts/*.test.ts` 是上一轮新写的)，需要适配
- **`StorySession` 内部用 `ttsService` 的地方**（如 `updateSpeed`）要改成 `player.updateSpeed`
- **`audioManager.getCurrentIndex()` 当前是私有字段**（`getQueueStatus().current` 暴露），要给 audioQueue 加 `getCurrentIndex()` 公共方法
- **现有 session-manager 4 个测试**要保持通过，可能要加 mock

## 6. 不做的事

- 不改 `selectedRoleId` 切换的 UI 流程（属于界面层，受 `patch_logic` 限制）
- 不删 `TtsService` 类（保留为 facade 透调到 StoryPlayer，向后兼容）
- 不动 `test/makestory-custom-voice.e2e.test.js`（miniprogram-automator 端到端，改 e2e 留后续 PR）
- 不动 `cloudfunctions/voice-manager`（云函数层）

## 7. 验证

- `npx vitest run`：所有新测试通过，老测试不破坏
- `npx tsc --no-Emit -p .`：无新增类型错误
- 手动验证 3 个场景（真机或 wx-auto.sh 模拟器）：
  1. 选内置小诺 → 走 cloud + XiaonuoNeural
  2. 选自定义贝塔11 → 走 siliconflow + references:[{uri}]
  3. 播放到第 3 段时切角色 → 第 3 段之后用新角色重新生成
