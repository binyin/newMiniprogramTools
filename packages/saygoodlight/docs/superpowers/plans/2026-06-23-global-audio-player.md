# 全局音频播放器单例化 设计文档

## 问题背景

长按打断正在播放的故事、发起录音、ASR 识别后启动新故事 → 新故事不播放。

根因：`AudioQueueManager` 是 per-session 实例，但 `wx.getBackgroundAudioManager()` 是全局单例。让短生命周期对象在长生命周期资源上注册/解绑监听器 → destroy 时 `offXxx` 全部失败（监听器泄漏）+ `stop()` 污染全局音频状态机 → 新 session 的播放事件被老监听器干扰 / 全局状态损坏 → 不播放。

## 设计原则

**资源随单例，状态随上下文。方法随资源（操作上下文数据）。**

- 全局资源（bgAudioManager、InnerAudioContext、监听器）由单例持有，生命周期 = app
- per-session 状态（queue、currentIndex、callbacks、播放控制标志）作为"上下文数据"暂存在单例里
- session 切换 = 替换上下文数据（赋值），无资源释放 → 无 offXxx → 无泄漏

## 类关系图

```
┌─────────────────────────────────────────────────────────────┐
│  StorySessionManager (per-app, 业务编排)                     │
│  职责: ASR/文本输入 → 创建/销毁 StorySession                  │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  StorySession (per-story, 生命周期编排)                 │  │
│  │  职责: LLM 生成 → TTS 合成 → 播放编排 → 历史/配额       │  │
│  │  ┌─────────────────┐    ┌─────────────────────────┐   │  │
│  │  │ StoryGenerator  │    │ StoryPlayer             │   │  │
│  │  │ (段落生成)       │    │ (TTS 合成编排)           │   │  │
│  │  └─────────────────┘    │  synthesizer + ttsQueue │   │  │
│  │                          └─────────────────────────┘   │  │
│  │  ┌─────────────────────────────────────────────────┐   │  │
│  │  │ PlaybackContext (纯数据, per-story)              │   │  │
│  │  │ { storyId, queue, currentIndex, callbacks, ... } │   │  │
│  │  └─────────────────────────────────────────────────┘   │  │
│  │           │ init(ctx) / reset()                         │  │
│  │           ▼                                            │  │
│  │  ┌─────────────────────────────────────────────────┐   │  │
│  │  │ GlobalAudioPlayer (单例, 生命周期=app)            │   │  │
│  │  │ 职责: 持有音频资源 + 路由事件到当前 ctx            │   │  │
│  │  │  - bgAudioManager (全局单例)                      │   │  │
│  │  │  - preloadedContext (全局单例)                    │   │  │
│  │  │  - 监听器 (构造时注册一次, 永不解绑)              │   │  │
│  │  │  - ctx: PlaybackContext | null (当前上下文)      │   │  │
│  │  └─────────────────────────────────────────────────┘   │  │
│  └───────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

## 职责划分

| 类 | 生命周期 | 职责 | 不做什么 |
|---|---|---|---|
| **GlobalAudioPlayer** (单例) | = app | 持有 bgAudioManager/InnerAudioContext + 监听器路由 + 操作当前 ctx 数据 | 不持有 session 业务状态、不调 LLM/TTS、不写历史 |
| **PlaybackContext** (数据) | = 一个故事 | 暂存当前故事的播放数据：queue、currentIndex、callbacks、播放控制标志 | 不是类，无方法，纯 interface |
| **StorySession** (per-story) | = 一个故事 | 故事全生命周期编排：驱动 LLM 生成、编排 TTS、init/reset 播放上下文、段落流处理、状态机、历史/配额 | 不持有音频底层资源、不注册/解绑监听器 |
| **StoryPlayer** (per-story) | = 一个故事 | TTS 合成编排：synthesizer + ttsQueue，切角色时换 provider + 重派发 | 不直接操作 bgAudioManager，通过 duck-type 接口调播放器 |
| **StorySessionManager** (per-app) | = app | 业务入口：ASR/文本输入 → 创建/销毁 StorySession、配额、角色配置 | 不碰音频资源 |

## 关键接口

### GlobalAudioPlayer

```typescript
class GlobalAudioPlayer {
  static getInstance(): GlobalAudioPlayer

  // session 启动时调：设置当前播放上下文
  init(ctx: PlaybackContext): void

  // 故事结束/切换时调：pause + ctx=null（不 stop, 不 offXxx）
  reset(): void

  // 段落加入队列（LLM 段落到达时调）
  addItem(index: number, text: string): void

  // 段落 TTS 就绪（StoryPlayer 回调时调）
  setAudioReady(index: number, audioUrl: string): void

  // 播放控制
  play(): void
  pause(): void
  resume(): void
  start(): void

  // 加载完整故事（playStory 路径用）
  loadStory(audioUrls: string[], texts?: string[]): void

  // 状态查询
  getCurrentIndex(): number
  getQueueStatus(): { total, current, ready, isPlaying }
  getAllAudioUrls(): string[]
  getItemText(index: number): string | undefined

  // 元数据
  setStoryTitle(title: string): void
  setBgmVolume(volume: number): void
  markGenerationComplete(): void
}
```

### PlaybackContext

```typescript
interface PlaybackContext {
  storyId: string
  queue: AudioQueueItem[]
  currentIndex: number
  callbacks: AudioQueueCallbacks
  isPlaying: boolean
  enabled: boolean
  pausedWhilePlaying: boolean
  pauseTime: number | null
  stoppedByUser: boolean
  storyTitle: string
  generationComplete: boolean
  firstAudioPlayedTime: number
  lastState: string
}
```

### AudioQueueCallbacks（session 注入，随 ctx 替换自动失效）

```typescript
interface AudioQueueCallbacks {
  onFirstAudioReady?: () => void
  onFirstAudioPlayed?: (timestamp: number) => void
  onAudioReady?: (index: number) => void
  onPlayStart?: (index: number, text: string) => void
  onPlayComplete?: (index: number) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onAllComplete?: () => void
  onPlayWaiting?: (currentIndex: number, total: number) => void
}
```

### StoryPlayer 的 duck-type 接口（不变）

```typescript
interface AudioQueueLike {
  getCurrentIndex(): number
  pause(): void
  play(): void
  setAudioReady(index: number, audioUrl: string): void
}
```
GlobalAudioPlayer 满足此接口，StoryPlayer 可直接传入。

## 关键不变量

1. **监听器只注册一次**：构造时 `onEnded/onPlay/onPause/onStop/onTimeUpdate/onError` 各注册一次，永不 `offXxx` → 无泄漏
2. **事件守卫**：每个监听器处理函数首行 `if (!this.ctx) return` → 无 ctx 时事件丢弃，不操作脏状态
3. **reset 用 pause 不用 stop**：`reset()` 调 `bgAudioManager.pause()` + `ctx=null`，不调 `stop()` → 不污染全局音频状态机
4. **ctx 是数据不是资源**：session 切换 = `init(newCtx)` 赋值，无资源释放 → 无失败点

## 故事切换流程

```
老 session.destroy()
  → audioPlayer.reset()          // pause + ctx=null, 监听器不动
新 session 构造
  → audioPlayer.init(newCtx)     // 设置新上下文
段落0 TTS 就绪
  → audioPlayer.setAudioReady(0, url)   // 触发 playCurrent
  → bgAudioManager.src = audioSrc
  → onPlay 触发 → 有 ctx → 正常播放
```

---

# 实现计划（执行用）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `AudioQueueManager`（per-session 实例 + 在全局 `bgAudioManager` 上注册/解绑监听器）重构为全局单例 `GlobalAudioPlayer`，session 切换时只切"播放上下文"数据，监听器构造时注册一次永不 offXxx，从根上消除长按打断后新故事不播放的 bug。

**Tech Stack:** TypeScript, 微信小程序 wx.getBackgroundAudioManager / wx.createInnerAudioContext, Vitest

## Global Constraints

- TS 模块化，单文件聚焦一个功能，单函数不超过 20 行
- 禁止硬编码，优先用云配置
- 所有用户业务操作必须有日志
- 所有错误必须有日志且包含上下文
- 监听器构造时注册一次，永不 offXxx
- `reset()` 用 `pause()` 不用 `stop()`（避免污染全局音频状态机）
- 事件处理首行必须有 `if (!this.ctx) return` 守卫
- 保留对外接口签名兼容（StoryPlayer 的 duck-type AudioQueueLike 仍要满足：getCurrentIndex/pause/play/setAudioReady）
- 保留现有日志锚点名称（PlayStart_TriggerPreload / PreloadNextParagraph / AudioEnded / BgAudio_Stopped 等），方便日志分析

## File Structure

| 文件 | 职责 | 动作 |
|---|---|---|
| `services/global-audio-player.ts` | 全局单例播放器：资源持有 + ctx 状态机 + 监听器路由 | **Create** |
| `services/audioQueue.service.ts` | 旧 per-session 播放管理器 | **Delete**（功能全部迁入 global-audio-player） |
| `services/story-session.ts` | 故事生命周期编排，改为持有 GlobalAudioPlayer 引用 + ctx | **Modify** |
| `services/story-player.ts` | TTS 合成编排，duck-type audioQueue 接口 | **Modify**（AudioQueueLike 注释更新） |
| `services/session-manager.ts` | session 创建/销毁 | **无需改**（通过 StorySession 间接用） |
| `app.ts` | app 启动初始化 | **Modify**（启动时 init 单例） |
| `test/global-audio-player.test.ts` | 单例播放器单测 | **Create** |
| `test/audioQueue.test.ts` | 旧测试 | **Delete**（功能迁入新测试） |
| `test/wx-mock.ts` | wx mock | **Modify**（bgAudioManager 支持 offXxx + 监听器计数 + InnerAudioContext 改单例） |

---

## Task 1: 扩展 wx-mock 支持单例语义

**Files:**
- Modify: `test/wx-mock.ts`

**Why:** 现有 `wx-mock.ts` 的 `createInnerAudioContext` 每次返回浅拷贝。单例播放器需要 `getBackgroundAudioManager` 始终返回同一实例，且要能验证"监听器只注册一次"。需要给 mockBgAudioManager 补 `onError`/`offXxx`/`_registeredListenerCounts` 和 `_triggerError`，并让 `createInnerAudioContext` 返回稳定单例。

- [ ] **Step 1: 给 mockBgAudioManager 补 onError、offXxx、监听器计数、_triggerError**

修改 `test/wx-mock.ts` 中 `mockBgAudioManager` 对象（约第 8-35 行），在现有字段后补：

```typescript
  const mockBgAudioManager = {
    src: '',
    title: '',
    coverImgUrl: '',
    currentTime: 0,
    duration: 0,
    paused: true,
    _listeners: {} as Record<string, Function[]>,
    onEnded(cb: Function) { this._listeners.ended = this._listeners.ended || []; this._listeners.ended.push(cb) },
    onPlay(cb: Function) { this._listeners.play = this._listeners.play || []; this._listeners.play.push(cb) },
    onPause(cb: Function) { this._listeners.pause = this._listeners.pause || []; this._listeners.pause.push(cb) },
    onStop(cb: Function) { this._listeners.stop = this._listeners.stop || []; this._listeners.stop.push(cb) },
    onTimeUpdate(cb: Function) { this._listeners.timeUpdate = this._listeners.timeUpdate || []; this._listeners.timeUpdate.push(cb) },
    onError(cb: Function) { this._listeners.error = this._listeners.error || []; this._listeners.error.push(cb) },
    offEnded(_cb?: Function) { this._listeners.ended = [] },
    offPlay(_cb?: Function) { this._listeners.play = [] },
    offPause(_cb?: Function) { this._listeners.pause = [] },
    offStop(_cb?: Function) { this._listeners.stop = [] },
    offTimeUpdate(_cb?: Function) { this._listeners.timeUpdate = [] },
    play() { this.paused = false; (this._listeners.play || []).forEach(cb => cb()) },
    pause() { this.paused = true; (this._listeners.pause || []).forEach(cb => cb()) },
    stop() { this.paused = true; this.src = ''; (this._listeners.stop || []).forEach(cb => cb()) },
    _triggerEnded() { (this._listeners.ended || []).forEach(cb => cb()) },
    _triggerTimeUpdate(time: number, duration: number) {
      this.currentTime = time
      this.duration = duration
      ;(this._listeners.timeUpdate || []).forEach(cb => cb())
    },
    _triggerError(err: any) { (this._listeners.error || []).forEach(cb => cb(err)) },
    seek(position: number) { this.currentTime = position },
    _registeredListenerCounts() {
      const c: Record<string, number> = {}
      for (const k of Object.keys(this._listeners)) c[k] = this._listeners[k].length
      return c
    }
  }
```

- [ ] **Step 2: createInnerAudioContext 改返回稳定单例**

修改 wxMock 中 `createInnerAudioContext`（约第 93 行）：
```typescript
    createInnerAudioContext: () => mockInnerAudioContext,
```
（去掉 `{ ...mockInnerAudioContext }` 浅拷贝）

- [ ] **Step 3: 运行现有测试确认未破坏**

Run: `npx vitest run test/audioQueue.test.ts`
Expected: 全部 PASS

- [ ] **Step 4: Commit**

```bash
git add test/wx-mock.ts
git commit -m "test(wx-mock): bgAudioManager 补 onError/offXxx/监听器计数, InnerAudioContext 改单例"
```

---

## Task 2: 写 GlobalAudioPlayer 失败测试（TDD）

**Files:**
- Create: `test/global-audio-player.test.ts`

**Why:** 这是整个重构的核心不变量。先写测试把不变量钉死，再写实现。测试覆盖：单例 + 监听器只注册一次 + reset 不解绑 + ctx 守卫 + init/reset 切换 + addAudio 自动播放 + 故事切换老 ctx 事件丢弃。

- [ ] **Step 1: 写测试文件**

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { GlobalAudioPlayer, PlaybackContext } from '../services/global-audio-player'

describe('GlobalAudioPlayer', () => {
  let player: GlobalAudioPlayer

  beforeEach(() => {
    player = GlobalAudioPlayer.getInstance()
    player.reset()
  })

  function makeCtx(storyId: string, callbacks: any = {}): PlaybackContext {
    return {
      storyId,
      queue: [],
      currentIndex: 0,
      callbacks,
      isPlaying: false,
      enabled: true,
      pausedWhilePlaying: false,
      pauseTime: null,
      stoppedByUser: false,
      storyTitle: 'test',
      generationComplete: false,
      firstAudioPlayedTime: 0,
      lastState: 'init'
    }
  }

  describe('单例 + 监听器只注册一次', () => {
    it('getInstance 多次返回同一实例', () => {
      expect(GlobalAudioPlayer.getInstance()).toBe(GlobalAudioPlayer.getInstance())
    })

    it('构造时监听器各注册恰好 1 次', () => {
      const bg = (wx as any)._getBgAudioManager()
      const counts = bg._registeredListenerCounts()
      expect(counts.ended).toBe(1)
      expect(counts.play).toBe(1)
      expect(counts.pause).toBe(1)
      expect(counts.stop).toBe(1)
      expect(counts.timeUpdate).toBe(1)
    })

    it('reset 后监听器数量不变（不解绑）', () => {
      player.reset()
      const bg = (wx as any)._getBgAudioManager()
      const counts = bg._registeredListenerCounts()
      expect(counts.ended).toBe(1)
      expect(counts.play).toBe(1)
    })
  })

  describe('ctx 守卫 - 无 ctx 时事件丢弃', () => {
    it('无 ctx 时 _triggerEnded 不报错', () => {
      const bg = (wx as any)._getBgAudioManager()
      expect(() => bg._triggerEnded()).not.toThrow()
    })

    it('无 ctx 时 _triggerTimeUpdate 不报错', () => {
      const bg = (wx as any)._getBgAudioManager()
      expect(() => bg._triggerTimeUpdate(5, 10)).not.toThrow()
    })

    it('无 ctx 时 _triggerError 不报错', () => {
      const bg = (wx as any)._getBgAudioManager()
      expect(() => bg._triggerError({ errMsg: 'test' })).not.toThrow()
    })
  })

  describe('init / reset 上下文切换', () => {
    it('init 设置 ctx, reset 清 ctx', () => {
      const ctx = makeCtx('story_a')
      player.init(ctx)
      player.reset()
      const bg = (wx as any)._getBgAudioManager()
      expect(() => bg._triggerEnded()).not.toThrow()
    })

    it('reset 用 pause 不用 stop (src 不清空)', () => {
      const ctx = makeCtx('story_a')
      player.init(ctx)
      player.addItem(0, 'hello')
      player.setAudioReady(0, 'https://test.com/0.mp3')
      const bg = (wx as any)._getBgAudioManager()
      const srcBefore = bg.src
      player.reset()
      expect(bg.src).toBe(srcBefore)
      expect(bg.paused).toBe(true)
    })
  })

  describe('addItem + addAudio 自动播放', () => {
    it('addItem + setAudioReady 触发 onFirstAudioReady', () => {
      const onFirstAudioReady = vi.fn()
      const ctx = makeCtx('story_a', { onFirstAudioReady })
      player.init(ctx)
      player.addItem(0, 'hello')
      player.setAudioReady(0, 'https://test.com/0.mp3')
      expect(onFirstAudioReady).toHaveBeenCalledTimes(1)
    })

    it('setAudioReady 触发 onPlayStart', () => {
      const onPlayStart = vi.fn()
      const ctx = makeCtx('story_a', { onPlayStart })
      player.init(ctx)
      player.addItem(0, 'hello')
      player.setAudioReady(0, 'https://test.com/0.mp3')
      expect(onPlayStart).toHaveBeenCalledWith(0, 'hello')
    })

    it('ended 推进到下一段', () => {
      const onPlayStart = vi.fn()
      const onPlayComplete = vi.fn()
      const ctx = makeCtx('story_a', { onPlayStart, onPlayComplete })
      player.init(ctx)
      player.addItem(0, 'first')
      player.addItem(1, 'second')
      player.setAudioReady(0, 'https://test.com/0.mp3')
      player.setAudioReady(1, 'https://test.com/1.mp3')
      const bg = (wx as any)._getBgAudioManager()
      bg._triggerEnded()
      expect(onPlayComplete).toHaveBeenCalledWith(0)
      expect(onPlayStart).toHaveBeenCalledWith(1, 'second')
    })
  })

  describe('故事切换 - 老 ctx 事件丢弃', () => {
    it('老 ctx 的 ended 事件不触发新 ctx 回调', () => {
      const oldOnPlayComplete = vi.fn()
      const oldCtx = makeCtx('story_old', { onPlayComplete: oldOnPlayComplete })
      player.init(oldCtx)
      player.addItem(0, 'old')
      player.setAudioReady(0, 'https://test.com/old.mp3')

      const newOnPlayComplete = vi.fn()
      const newCtx = makeCtx('story_new', { onPlayComplete: newOnPlayComplete })
      player.reset()
      player.init(newCtx)

      const bg = (wx as any)._getBgAudioManager()
      bg._triggerEnded()

      expect(oldOnPlayComplete).not.toHaveBeenCalled()
      expect(newOnPlayComplete).not.toHaveBeenCalled()
    })

    it('reset 后 timeUpdate 不触发老 callbacks', () => {
      const oldOnTimeUpdate = vi.fn()
      const oldCtx = makeCtx('story_old', { onTimeUpdate: oldOnTimeUpdate })
      player.init(oldCtx)
      player.reset()
      const bg = (wx as any)._getBgAudioManager()
      bg._triggerTimeUpdate(5, 10)
      expect(oldOnTimeUpdate).not.toHaveBeenCalled()
    })
  })

  describe('loadStory + start', () => {
    it('loadStory 加载完整故事后 start 可播放', () => {
      const onPlayStart = vi.fn()
      const ctx = makeCtx('story_a', { onPlayStart })
      player.init(ctx)
      player.loadStory(['https://test.com/1.mp3', 'https://test.com/2.mp3'], ['第一段', '第二段'])
      player.start()
      expect(onPlayStart).toHaveBeenCalledWith(0, '第一段')
    })
  })
})
```

- [ ] **Step 2: 运行测试确认 FAIL（模块不存在）**

Run: `npx vitest run test/global-audio-player.test.ts`
Expected: FAIL，错误 `Failed to resolve import "../services/global-audio-player"`

- [ ] **Step 3: Commit**

```bash
git add test/global-audio-player.test.ts
git commit -m "test(global-audio-player): 写失败测试 - 单例/守卫/ctx 切换"
```

---

## Task 3: 实现 GlobalAudioPlayer 单例

**Files:**
- Create: `services/global-audio-player.ts`

**Why:** 实现 Task 2 钉死的不变量。把原 `AudioQueueManager` 的所有播放逻辑迁入，字段从实例字段改为 `this.ctx.xxx` 访问，监听器构造时注册一次永不 offXxx，每个事件处理函数首行 `if (!this.ctx) return` 守卫，`reset()` 用 `pause()` 不用 `stop()`。

**Interfaces:**
- Consumes: `StatusLogger, PlayStatus` from `./story.status.js`, `Messages` from `../utils/messages.js`, `logger` from `../utils/logger.js`
- Produces: `GlobalAudioPlayer` 类 + `PlaybackContext` / `AudioQueueItem` / `AudioQueueCallbacks` interfaces

- [ ] **Step 1: 写 services/global-audio-player.ts**

核心结构（实现者参照设计文档的接口签名 + 原 AudioQueueManager 逻辑迁移）：

```typescript
import { StatusLogger, PlayStatus } from './story.status.js'
import { Messages } from '../utils/messages.js'
import { logger } from '../utils/logger.js'

export interface AudioQueueItem {
  index: number
  text: string
  audioUrl: string
  status: 'pending' | 'converting' | 'ready' | 'playing' | 'played'
}

export interface AudioQueueCallbacks {
  onFirstAudioReady?: () => void
  onFirstAudioPlayed?: (timestamp: number) => void
  onAudioReady?: (index: number) => void
  onPlayStart?: (index: number, text: string) => void
  onPlayComplete?: (index: number) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onAllComplete?: () => void
  onPlayWaiting?: (currentIndex: number, total: number) => void
}

export interface PlaybackContext {
  storyId: string
  queue: AudioQueueItem[]
  currentIndex: number
  callbacks: AudioQueueCallbacks
  isPlaying: boolean
  enabled: boolean
  pausedWhilePlaying: boolean
  pauseTime: number | null
  stoppedByUser: boolean
  storyTitle: string
  generationComplete: boolean
  firstAudioPlayedTime: number
  lastState: string
}

const COVER_URL = 'https://636c-cloud1-0guiskpadbfb2681-1422354745.tcb.qcloud.la/cover/icon.jpg'

export class GlobalAudioPlayer {
  private static instance: GlobalAudioPlayer | null = null
  private bgAudioManager: any = null
  private preloadedContext: any = null
  private ctx: PlaybackContext | null = null
  private listenersBound = false

  private constructor() { this.initAudioContexts() }

  static getInstance(): GlobalAudioPlayer {
    if (!GlobalAudioPlayer.instance) GlobalAudioPlayer.instance = new GlobalAudioPlayer()
    return GlobalAudioPlayer.instance
  }

  private initAudioContexts(): void {
    this.bgAudioManager = wx.getBackgroundAudioManager()
    this.preloadedContext = wx.createInnerAudioContext()
    if (this.listenersBound) return
    this.bgAudioManager.onEnded(() => this.onAudioEnded())
    this.bgAudioManager.onPlay(() => this.onPlay())
    this.bgAudioManager.onPause(() => this.onPause())
    this.bgAudioManager.onStop(() => this.onStop())
    this.bgAudioManager.onTimeUpdate(() => this.onTimeUpdate())
    if (this.bgAudioManager.onError) this.bgAudioManager.onError((err: any) => this.onError(err))
    this.listenersBound = true
  }

  init(ctx: PlaybackContext): void {
    this.ctx = ctx
    logger.info('GlobalAudioPlayer', 'init', { storyId: ctx.storyId, queueLen: ctx.queue.length })
  }

  reset(): void {
    if (this.ctx) logger.info('GlobalAudioPlayer', 'reset', { storyId: this.ctx.storyId })
    if (this.bgAudioManager) {
      try { this.bgAudioManager.pause() } catch (e) { logger.warn('GlobalAudioPlayer', 'reset pause failed', e) }
    }
    this.ctx = null
  }

  // 事件处理 - 首行守卫
  private onAudioEnded(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    const item = ctx.queue[ctx.currentIndex]
    if (item) item.status = 'played'
    const completedIndex = ctx.currentIndex
    logger.info('GlobalAudioPlayer', 'AudioEnded', { completedIndex, nextIndex: ctx.currentIndex + 1, queueLength: ctx.queue.length, storyId: ctx.storyId })
    ctx.callbacks.onPlayComplete?.(completedIndex)
    ctx.currentIndex++
    ctx.isPlaying = false
    const prev = ctx.lastState
    ctx.lastState = PlayStatus.Paragraph as string
    StatusLogger.play(prev, PlayStatus.Paragraph, 'onAudioEnded()', completedIndex, ctx.queue.length)
    if (ctx.enabled) this.playCurrent()
  }

  private onPlay(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.isPlaying = true
    if (ctx.currentIndex === 0 && ctx.firstAudioPlayedTime === 0) {
      ctx.firstAudioPlayedTime = Date.now()
      ctx.callbacks.onFirstAudioPlayed?.(ctx.firstAudioPlayedTime)
    }
  }

  private onPause(): void {
    if (!this.ctx) return
    this.ctx.isPlaying = false
  }

  private onStop(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.isPlaying = false
    ctx.stoppedByUser = true
    logger.warn('GlobalAudioPlayer', 'BgAudio_Stopped', {
      index: ctx.currentIndex, queueLength: ctx.queue.length,
      pausedWhilePlaying: ctx.pausedWhilePlaying, storyId: ctx.storyId
    })
  }

  private onTimeUpdate(): void {
    if (!this.ctx) return
    if (!this.bgAudioManager) return
    const ctx = this.ctx
    if (ctx.callbacks.onTimeUpdate) {
      ctx.callbacks.onTimeUpdate(this.bgAudioManager.currentTime || 0, this.bgAudioManager.duration || 0)
    }
  }

  private onError(err: any): void {
    if (!this.ctx) return
    const ctx = this.ctx
    logger.warn('GlobalAudioPlayer', 'BgAudio_Error', {
      error: err?.errMsg || err?.message || 'Unknown',
      index: ctx.currentIndex, queueLength: ctx.queue.length,
      isPlaying: ctx.isPlaying, storyId: ctx.storyId
    })
  }

  // 队列操作
  addItem(index: number, text: string): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.queue.push({ index, text, audioUrl: '', status: 'pending' })
    if (index === ctx.currentIndex && !ctx.isPlaying && ctx.enabled) this.playCurrent()
  }

  loadStory(audioUrls: string[], texts?: string[]): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.queue = []
    ctx.currentIndex = 0
    ctx.generationComplete = true
    for (let i = 0; i < audioUrls.length; i++) {
      ctx.queue.push({ index: i, text: texts?.[i] || '', audioUrl: audioUrls[i], status: 'ready' })
    }
  }

  setAudioReady(index: number, audioUrl: string): void {
    if (!this.ctx) return
    const ctx = this.ctx
    const item = ctx.queue.find(q => q.index === index)
    if (!item) return
    item.audioUrl = audioUrl
    item.status = 'ready'
    if (index === 0 && !ctx.isPlaying) {
      const prev = ctx.lastState
      ctx.lastState = PlayStatus.WaitingTts as string
      StatusLogger.play(prev, PlayStatus.WaitingTts, 'setAudioReady()')
      ctx.callbacks.onFirstAudioReady?.()
    }
    if (index === ctx.currentIndex && !ctx.isPlaying && ctx.enabled) this.playCurrent()
    ctx.callbacks.onAudioReady?.(index)
  }

  private playCurrent(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    if (ctx.currentIndex >= ctx.queue.length) {
      if (ctx.generationComplete) {
        ctx.callbacks.onAllComplete?.()
        const prev = ctx.lastState
        ctx.lastState = PlayStatus.Complete as string
        StatusLogger.play(prev, PlayStatus.Complete, 'playCurrent(complete)', ctx.queue.length, ctx.queue.length)
      } else {
        const prev = ctx.lastState
        ctx.lastState = PlayStatus.WaitingData as string
        StatusLogger.play(prev, PlayStatus.WaitingData, 'playCurrent(waiting)', ctx.currentIndex, ctx.queue.length)
        ctx.callbacks.onPlayWaiting?.(ctx.currentIndex, ctx.queue.length)
        logger.warn('GlobalAudioPlayer', 'PlayCurrent_WaitingGeneration', { currentIndex: ctx.currentIndex, queueLength: ctx.queue.length, generationComplete: ctx.generationComplete, storyId: ctx.storyId })
      }
      return
    }
    const item = ctx.queue[ctx.currentIndex]
    if (!item || !item.audioUrl) {
      const prev = ctx.lastState
      ctx.lastState = PlayStatus.WaitingData as string
      StatusLogger.play(prev, PlayStatus.WaitingData, 'playCurrent(missing_url)', ctx.currentIndex, ctx.queue.length)
      logger.warn('GlobalAudioPlayer', 'PlayCurrent_MissingAudioUrl', { index: ctx.currentIndex, hasItem: !!item, hasAudioUrl: item?.audioUrl, queueLength: ctx.queue.length, generationComplete: ctx.generationComplete, storyId: ctx.storyId })
      ctx.callbacks.onPlayWaiting?.(ctx.currentIndex, ctx.queue.length)
      return
    }
    item.status = 'playing'
    const audioSrc = item.audioUrl.includes('://') ? item.audioUrl : `${wx.env.USER_DATA_PATH}/${item.audioUrl}`
    if (ctx.currentIndex === 0) {
      this.bgAudioManager.title = ctx.storyTitle
      this.bgAudioManager.coverImgUrl = COVER_URL
    }
    this.bgAudioManager.src = audioSrc
    ctx.isPlaying = true
    logger.info('GlobalAudioPlayer', 'playCurrent', { index: ctx.currentIndex, total: ctx.queue.length, storyId: ctx.storyId })
    ctx.callbacks.onPlayStart?.(ctx.currentIndex, item.text)
    const prev = ctx.lastState
    ctx.lastState = PlayStatus.Paragraph as string
    StatusLogger.play(prev, PlayStatus.Paragraph, 'playCurrent()', ctx.currentIndex, ctx.queue.length)
    this.preloadNext()
  }

  private preloadNext(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    const nextIndex = ctx.currentIndex + 1
    if (nextIndex >= ctx.queue.length) return
    const nextItem = ctx.queue[nextIndex]
    if (nextItem && nextItem.audioUrl && this.preloadedContext) {
      const audioSrc = nextItem.audioUrl.includes('://') ? nextItem.audioUrl : `${wx.env.USER_DATA_PATH}/${nextItem.audioUrl}`
      this.preloadedContext.src = audioSrc
    }
  }

  start(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    let readyIndex = -1
    for (let i = 0; i < ctx.queue.length; i++) {
      if (ctx.queue[i].audioUrl && ctx.queue[i].status === 'ready') { readyIndex = i; break }
    }
    if (readyIndex >= 0) {
      ctx.currentIndex = readyIndex
      const prev = ctx.lastState
      ctx.lastState = PlayStatus.StartPlaying as string
      StatusLogger.play(prev, PlayStatus.StartPlaying, 'start()', readyIndex, ctx.queue.length)
      this.playCurrent()
    } else if (ctx.queue.length > 0 && ctx.queue[0].audioUrl) {
      const prev = ctx.lastState
      ctx.lastState = PlayStatus.StartPlaying as string
      StatusLogger.play(prev, PlayStatus.StartPlaying, 'start()')
      this.playCurrent()
    }
  }

  play(): void { this.start() }

  pause(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.enabled = false
    ctx.pausedWhilePlaying = ctx.isPlaying
    const ct = this.bgAudioManager.currentTime
    ctx.pauseTime = ct != null ? ct : null
    this.bgAudioManager.pause()
    logger.info('GlobalAudioPlayer', 'pause', { pausedWhilePlaying: ctx.pausedWhilePlaying, pauseTime: ctx.pauseTime, storyId: ctx.storyId })
  }

  resume(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.enabled = true
    if (ctx.stoppedByUser) {
      ctx.stoppedByUser = false
      this.playCurrent()
      logger.info('GlobalAudioPlayer', 'resumeAfterStop', { index: ctx.currentIndex, storyId: ctx.storyId })
      return
    }
    if (ctx.pausedWhilePlaying) {
      if (this.bgAudioManager) {
        if (ctx.pauseTime != null) { this.bgAudioManager.seek(ctx.pauseTime); ctx.pauseTime = null }
        this.bgAudioManager.play()
      }
      ctx.isPlaying = true
      logger.info('GlobalAudioPlayer', 'resumeWithSeek', { seekTo: ctx.pauseTime, storyId: ctx.storyId })
    } else {
      logger.info('GlobalAudioPlayer', 'resumeWithoutSeek', { playCurrent: true, storyId: ctx.storyId })
    }
    ctx.pausedWhilePlaying = false
    ctx.pauseTime = null
  }

  setStoryTitle(title: string): void { if (this.ctx) this.ctx.storyTitle = title }
  setBgmVolume(volume: number): void { if (this.preloadedContext) this.preloadedContext.volume = volume }

  getQueueStatus() {
    if (!this.ctx) return { total: 0, current: 0, ready: 0, isPlaying: false }
    const ctx = this.ctx
    return {
      total: ctx.queue.length,
      current: ctx.currentIndex,
      ready: ctx.queue.filter(q => q.status === 'ready').length,
      isPlaying: ctx.isPlaying
    }
  }

  getCurrentIndex(): number { return this.ctx?.currentIndex ?? 0 }

  getItemText(index: number): string | undefined {
    if (!this.ctx) return undefined
    return this.ctx.queue.find(q => q.index === index)?.text
  }

  getPlayableCount(): number {
    if (!this.ctx) return 0
    return this.ctx.queue.filter(q => q.status === 'ready').length
  }

  getAllAudioUrls(): string[] {
    if (!this.ctx) return []
    return this.ctx.queue.filter(q => q.audioUrl).map(q => q.audioUrl)
  }

  markGenerationComplete(): void {
    if (!this.ctx) return
    const ctx = this.ctx
    ctx.generationComplete = true
    if (ctx.currentIndex >= ctx.queue.length && !ctx.isPlaying) {
      ctx.callbacks.onAllComplete?.()
      const prev = ctx.lastState
      ctx.lastState = PlayStatus.Complete as string
      StatusLogger.play(prev, PlayStatus.Complete, 'markGenerationComplete()', ctx.queue.length, ctx.queue.length)
    }
  }
}
```

- [ ] **Step 2: 运行 Task 2 的测试确认 PASS**

Run: `npx vitest run test/global-audio-player.test.ts`
Expected: 全部 PASS

- [ ] **Step 3: Commit**

```bash
git add services/global-audio-player.ts
git commit -m "feat(global-audio-player): 单例播放器 - 监听器构造时注册一次, ctx 守卫, reset 用 pause"
```

---

## Task 4: StorySession 改用 GlobalAudioPlayer

**Files:**
- Modify: `services/story-session.ts`

**Why:** 接入新单例，StorySession 不再 new AudioQueueManager，改为 init/reset 一个 PlaybackContext。destroy 时调 `audioPlayer.reset()` 不调 `destroy()`。

**Interfaces:**
- Consumes: `GlobalAudioPlayer, PlaybackContext, AudioQueueItem, AudioQueueCallbacks` from `./global-audio-player`
- Produces: StorySession 持有 `audioPlayer: GlobalAudioPlayer` + `playbackCtx: PlaybackContext`

- [ ] **Step 1: 改 import（第 4 行）**

`import { AudioQueueManager } from './audioQueue.service'` → `import { GlobalAudioPlayer, PlaybackContext, AudioQueueItem, AudioQueueCallbacks } from './global-audio-player'`

- [ ] **Step 2: 改字段声明（第 38 行）**

`private audioManager: AudioQueueManager` → `private audioPlayer: GlobalAudioPlayer` + 新增 `private playbackCtx: PlaybackContext`

- [ ] **Step 3: 改构造里 audioManager 创建（第 67-99 行整块）**

替换 `this.audioManager = new AudioQueueManager({...})` 整块为：构造 audioCallbacks + 构造 playbackCtx + `this.audioPlayer = GlobalAudioPlayer.getInstance()` + `this.audioPlayer.init(this.playbackCtx)`。callbacks 内容保持不变（onFirstAudioReady/onFirstAudioPlayed/onPlayStart/onPlayComplete/onTimeUpdate/onAllComplete/onPlayWaiting/onAudioReady）。

- [ ] **Step 4: 改 StoryPlayer 构造里 audioQueue 字段（第 111 行）**

`audioQueue: this.audioManager` → `audioQueue: this.audioPlayer`

- [ ] **Step 5: 全文替换 this.audioManager → this.audioPlayer**

所有 `this.audioManager.xxx` 调用改为 `this.audioPlayer.xxx`（getAudioUrls/pause/resume/loadStory/start/setBgmVolume/getItemText/setAudioReady/addItem/getAllAudioUrls/markGenerationComplete）

- [ ] **Step 6: 改 destroy（第 193-209 行）**

`this.audioManager.destroy()` + try/catch → `this.audioPlayer.reset()` + try/catch

- [ ] **Step 7: 运行 story-session 测试**

Run: `npx vitest run test/story-session.test.ts`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add services/story-session.ts
git commit -m "refactor(story-session): 改用 GlobalAudioPlayer 单例, destroy 调 reset 不调 destroy"
```

---

## Task 5: StoryPlayer duck-type 注释对齐

**Files:**
- Modify: `services/story-player.ts:11-16`

**Why:** AudioQueueLike 注释更新为"可传 GlobalAudioPlayer"，无代码逻辑变化。

- [ ] **Step 1: 更新 AudioQueueLike 注释**

```typescript
/**
 * AudioQueueLike = 播放层抽象, StoryPlayer 只需要 pause/play/getCurrentIndex/setAudioReady
 *
 * 故意做成 duck-type 接口, 避免 StoryPlayer 强依赖 GlobalAudioPlayer 类
 * (测试时可以传 mock; 真接入时传 GlobalAudioPlayer.getInstance())
 */
```

- [ ] **Step 2: 运行 tts 单测**

Run: `npx vitest run test/tts/`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add services/story-player.ts
git commit -m "docs(story-player): AudioQueueLike 注释更新为 GlobalAudioPlayer"
```

---

## Task 6: app.ts 启动时初始化 GlobalAudioPlayer

**Files:**
- Modify: `app.ts`

**Why:** 确保单例在 app 启动时就构造，监听器注册一次。显式 init 让时序明确 + 日志可追溯。

- [ ] **Step 1: 在 app.ts 顶部加 import**

`import { GlobalAudioPlayer } from './services/global-audio-player'`

- [ ] **Step 2: 在 onLaunch 开头加初始化**

`GlobalAudioPlayer.getInstance()`

- [ ] **Step 3: Commit**

```bash
git add app.ts
git commit -m "feat(app): onLaunch 显式初始化 GlobalAudioPlayer 单例"
```

---

## Task 7: 删除旧 AudioQueueManager + 旧测试

**Files:**
- Delete: `services/audioQueue.service.ts`
- Delete: `test/audioQueue.test.ts`

- [ ] **Step 1: 确认无残留引用**

Run: `grep -rn "audioQueue.service\|AudioQueueManager" services/ pages/ app.ts test/ --include="*.ts"`
Expected: 只有 `test/audioQueue.test.ts` 自己引用

- [ ] **Step 2: 删除两个文件**

`git rm services/audioQueue.service.ts test/audioQueue.test.ts`

- [ ] **Step 3: 跑全量测试**

Run: `npx vitest run`
Expected: 全部 PASS

- [ ] **Step 4: Commit**

```bash
git commit -m "refactor: 删除旧 AudioQueueManager, 功能全部迁入 GlobalAudioPlayer"
```

---

## Task 8: 全量回归 + TypeScript 编译检查

- [ ] **Step 1: TypeScript 编译**

Run: `npx tsc --noEmit 2>&1 | head -30`
Expected: 无新增错误（项目固有的 wx/getApp 未定义警告不算）

- [ ] **Step 2: 全量 vitest**

Run: `npx vitest run`
Expected: 全部 PASS

- [ ] **Step 3: 检查日志锚点保留**

Run: `grep -rn "PlayStart_TriggerPreload\|PreloadNextParagraph\|AudioEnded\|BgAudio_Stopped\|Preload_Complete" services/`
Expected: 都在 `global-audio-player.ts` 或 `story-session.ts` 中保留

- [ ] **Step 4: 如有遗漏修复后 commit**

```bash
git add -A && git commit -m "chore: 全量回归通过"
```
