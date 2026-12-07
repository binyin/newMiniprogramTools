# AudioQueueManager 单例化重构方案

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 AudioQueueManager 从"每个 StorySession 创建/销毁"改为"StorySessionManager 级别的长生命周期单例"，彻底消除 bgAudioManager 事件在 session 切换时的异步泄漏。

**Architecture:** AudioQueueManager 在 StorySessionManager 构造时创建一次，绑定 bgAudioManager 一次。新故事开始时只做 `reset()`（清空队列+停止播放），不销毁不重新绑定。StorySession 通过引用共享同一个 AudioQueueManager 实例。回调通过 `setCallbacks()` 动态更新。

**Tech Stack:** TypeScript, 微信小程序 BackgroundAudioManager

---

## 核心设计变更

### 之前
```
StorySessionManager
  └─ StorySession1 (创建) → new AudioQueueManager → bind bgAudioManager
  └─ StorySession1 (销毁) → audioManager.destroy() → off*() → bgAudioManager.stop() [异步残留!]
  └─ StorySession2 (创建) → new AudioQueueManager → bind bgAudioManager [收到残留事件!]
```

### 之后
```
StorySessionManager
  └─ audioQueue: AudioQueueManager (构造时创建一次，bind bgAudioManager 一次)
  └─ StorySession1 → audioQueue.setCallbacks(cbs1) → audioQueue.reset() → 使用
  └─ StorySession2 → audioQueue.setCallbacks(cbs2) → audioQueue.reset() → 使用
```

### 关键约束
- bgAudioManager 是全局单例，`on*()` 绑定后永不重新绑定
- `reset()` 替代 `destroy()`：清空队列、停止播放、重置状态，但不解绑事件
- `setCallbacks()` 替代构造时注入：每次新 session 更新回调引用
- StoryPlayer 的 AudioQueueLike 接口不变

---

## 文件变更清单

| 文件 | 操作 | 说明 |
|------|------|------|
| `services/audioQueue.service.ts` | 重构 | 去掉 `destroyed`/`destroy()`，加 `reset()`/`setCallbacks()` |
| `services/story-session.ts` | 重构 | 不再创建 AudioQueueManager，接收外部引用 |
| `services/session-manager.ts` | 修改 | 构造时创建 AudioQueueManager，传递给 session |
| `services/story-player.ts` | 不变 | AudioQueueLike 接口不变 |
| `test/audioQueue.test.ts` | 更新 | 适配新接口 |
| `test/story-session.test.ts` | 更新 | 适配新接口 |
| `test/tts/custom-voice.test.ts` | 不变 | 已用 mock |

---

## Task 1: 重构 AudioQueueManager — 去掉 destroy，加 reset/setCallbacks

**Files:**
- Modify: `services/audioQueue.service.ts`

**核心变更：**

1. 删除 `destroyed: boolean` 属性
2. 删除 `destroy()` 方法
3. 新增 `reset()` 方法：清空队列+停止播放+重置状态（保留 bgAudioManager 绑定）
4. 新增 `setCallbacks(callbacks)` 方法：动态更新回调引用
5. 所有回调中的 `if (this.destroyed) return` 检查移除
6. `boundOnPlay`/`boundOnStop`/`boundOnPause` 中的 `if (this.destroyed)` 检查移除
7. `playCurrent()`/`onAudioEnded()`/`setAudioReady()`/`markGenerationComplete()` 中的 `if (this.destroyed)` 检查移除
8. 修复 `setAudioReady()` 中 `onFirstAudioReady` 的判断条件：从 `!this.isPlaying` 改为 `!this.firstAudioReadyFired`

**reset() 实现：**
```typescript
reset(): void {
  // 停止当前播放
  if (this.bgAudioManager) {
    try { this.bgAudioManager.stop() } catch (e) {}
  }
  if (this.preloadedContext) {
    try { this.preloadedContext.stop() } catch (e) {}
  }
  // 清空队列和状态
  this.queue = []
  this.currentIndex = 0
  this.isPlaying = false
  this.generationComplete = false
  this.pausedWhilePlaying = false
  this.enabled = true
  this.pauseTime = null
  this.firstAudioPlayedTime = 0
  this.firstAudioReadyFired = false
}
```

**setCallbacks() 实现：**
```typescript
setCallbacks(callbacks: AudioQueueCallbacks): void {
  this.callbacks = callbacks
}
```

- [ ] **Step 1: 修改 AudioQueueManager**

删除 `destroyed` 属性（第45行），删除 `destroy()` 方法（第415-484行），新增 `reset()` 和 `setCallbacks()` 方法。移除所有 `if (this.destroyed) return` 检查。修改 `setAudioReady()` 第165行条件。

- [ ] **Step 2: 运行测试确认破坏**

Run: `npx vitest run test/audioQueue.test.ts`
预期：部分测试失败（引用了 destroy/destroyed）

- [ ] **Step 3: 更新 audioQueue.test.ts**

移除所有 `destroy()`/`destroyed` 相关的测试用例和断言。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/audioQueue.test.ts`
预期：全部通过

- [ ] **Step 5: Commit**

```bash
git add services/audioQueue.service.ts test/audioQueue.test.ts
git commit -m "refactor(audioQueue): replace destroy with reset, add setCallbacks, remove destroyed guard"
```

---

## Task 2: 重构 StorySession — 不再创建 AudioQueueManager，接收外部引用

**Files:**
- Modify: `services/story-session.ts`
- Modify: `services/story.types.ts` (SessionConfig 接口)

**核心变更：**

1. `SessionConfig` 接口新增 `audioQueue: AudioQueueManager` 字段（必选）
2. StorySession 构造函数不再调用 `buildAudioManager()`，改为接收 `config.audioQueue`
3. 删除 `buildAudioManager()` 方法
4. 删除 `buildAudioCallbacks()` 方法中的 `onFirstAudioReady` 等回调，改为在 `setCallbacks()` 中设置
5. 新增 `bindCallbacks()` 方法：将 StorySession 的处理器绑定到 AudioQueueManager 的回调
6. `destroy()` 中不再调用 `audioManager.destroy()`，改为调用 `audioManager.reset()` + 解绑回调（设为 null）
7. `handleFirstAudioReady`/`handlePlayStart`/`handleAllComplete` 等处理器不变

**关键设计：**
- StorySession 在构造时通过 `audioQueue.setCallbacks(bindCallbacks())` 绑定回调
- StorySession 在 destroy 时通过 `audioQueue.setCallbacks({})` 解绑回调

- [ ] **Step 1: 修改 SessionConfig 接口**

在 `services/story.types.ts` 或 `services/story-session.ts` 的 `SessionConfig` 中新增：
```typescript
audioQueue: AudioQueueManager
```

- [ ] **Step 2: 修改 StorySession 构造函数**

```typescript
constructor(config: SessionConfig) {
  // ... 其他初始化 ...
  this.audioManager = config.audioQueue  // 接收外部实例
  this.audioManager.reset()              // 清空上一个 session 的状态
  this.audioManager.setCallbacks(this.buildAudioCallbacks())
  // ... 不再调用 buildAudioManager() ...
}
```

- [ ] **Step 3: 修改 StorySession.destroy()**

```typescript
destroy(): void {
  if (this.destroyed) return
  this.destroyed = true
  // ... 其他清理 ...
  this.audioManager.reset()           // 停止播放，清空队列
  this.audioManager.setCallbacks({})  // 解绑回调
  // 不再调用 audioManager.destroy()
}
```

- [ ] **Step 4: 删除 buildAudioManager() 方法**

整个方法删除（第77-82行）。

- [ ] **Step 5: 运行测试确认破坏**

Run: `npx vitest run test/story-session.test.ts`
预期：失败（SessionConfig 缺少 audioQueue 字段）

- [ ] **Step 6: 更新 story-session.test.ts**

构造 SessionConfig 时传入 mock AudioQueueManager：
```typescript
const mockAudioQueue = new AudioQueueManager()
// 或
const mockAudioQueue = { reset: vi.fn(), setCallbacks: vi.fn(), ... } as any
```

- [ ] **Step 7: 运行测试确认通过**

Run: `npx vitest run test/story-session.test.ts`
预期：全部通过

- [ ] **Step 8: Commit**

```bash
git add services/story-session.ts services/story.types.ts test/story-session.test.ts
git commit -m "refactor(session): receive AudioQueueManager via config instead of creating it"
```

---

## Task 3: 修改 StorySessionManager — 创建并持有 AudioQueueManager 单例

**Files:**
- Modify: `services/session-manager.ts`

**核心变更：**

1. 新增 `private audioQueue: AudioQueueManager` 属性，在构造函数中创建
2. 所有创建 `new StorySession(config)` 的地方，将 `this.audioQueue` 传入 config
3. `destroy()` 方法不再需要处理 AudioQueueManager（它不销毁了）
4. 传递 `this.audioQueue` 到每个新 session

**涉及创建 session 的位置（共3处）：**

| 位置 | 方法 | 当前代码 |
|------|------|----------|
| 第320行 | `onValidInputInternal()` | `this.activeSession = new StorySession(config)` |
| 第458行 | `playStory()` | `this.activeSession = new StorySession(config)` |
| (已有 config 构建) | 两处 | 需加 `audioQueue: this.audioQueue` |

- [ ] **Step 1: 在 StorySessionManager 中创建 AudioQueueManager**

```typescript
import { AudioQueueManager } from './audioQueue.service'

export class StorySessionManager {
  private audioQueue: AudioQueueManager
  
  constructor(callbacks: MakeStoryCallbacks) {
    this.callbacks = callbacks
    this.audioQueue = new AudioQueueManager()  // 构造时创建，绑定 bgAudioManager 一次
    // ... 其余不变 ...
  }
}
```

- [ ] **Step 2: 在 onValidInputInternal 的 config 中传入 audioQueue**

找到第360-371行的 config 构建，加入：
```typescript
const config: SessionConfig = {
  ...existing fields,
  audioQueue: this.audioQueue
}
```

- [ ] **Step 3: 在 playStory 的 config 中传入 audioQueue**

找到第503-511行的 config 构建，加入：
```typescript
const config: SessionConfig = {
  ...existing fields,
  audioQueue: this.audioQueue
}
```

- [ ] **Step 4: 运行全部测试**

Run: `npx vitest run`
预期：全部通过

- [ ] **Step 5: Commit**

```bash
git add services/session-manager.ts
git commit -m "refactor(manager): own AudioQueueManager singleton, pass to sessions"
```

---

## Task 4: 修复 setAudioReady 中 onFirstAudioReady 的竞态条件

**Files:**
- Modify: `services/audioQueue.service.ts`

**问题：** bgAudioManager.stop() 是异步的，旧 session 的异步 stop 可能在新 session 启动后触发 onPlay，将 isPlaying 误设为 true。导致 setAudioReady(0) 中 `onFirstAudioReady` 被跳过。

**修复：** 将 setAudioReady() 第165行的判断条件从 `!this.isPlaying` 改为 `!this.firstAudioReadyFired`。

```typescript
// 修复前
if (index === 0 && !this.isPlaying) {
  ...
  this.firstAudioReadyFired = true
  this.callbacks?.onFirstAudioReady?.()
}

// 修复后
if (index === 0 && !this.firstAudioReadyFired) {
  ...
  this.firstAudioReadyFired = true
  this.callbacks?.onFirstAudioReady?.()
}
```

**注意：** 这个修复可能已在 Task 1 中完成。如果 Task 1 已包含此修改，此 Task 标记为已完成。

- [ ] **Step 1: 确认/实施修复**

检查 `setAudioReady()` 第165行。如果仍是 `!this.isPlaying`，改为 `!this.firstAudioReadyFired`。

- [ ] **Step 2: 运行测试**

Run: `npx vitest run test/audioQueue.test.ts`
预期：通过

- [ ] **Step 3: Commit (如果做了修改)**

```bash
git add services/audioQueue.service.ts
git commit -m "fix(audioQueue): onFirstAudioReady uses firstAudioReadyFired instead of isPlaying"
```

---

## Task 5: 全量测试 + 类型检查

**Files:** 无新增

- [ ] **Step 1: 类型检查**

Run: `npx tsc --noEmit`
预期：无错误

- [ ] **Step 2: 全量测试**

Run: `npx vitest run`
预期：404+ 通过，2 个预存 startup-logs 失败（已知问题）

- [ ] **Step 3: 修复类型错误（如有）**

根据 tsc 报告逐一修复。

- [ ] **Step 4: Commit (如有修复)**

```bash
git add -A
git commit -m "fix: resolve type errors from audio queue singleton refactor"
```

---

## Task 6: 清理遗留代码 + 最终提交

- [ ] **Step 1: 检查是否还有 destroy 相关引用**

```bash
grep -rn "audioManager\.destroy\|audioQueue\.destroy\|\.destroy()" services/audioQueue.service.ts services/story-session.ts
```
预期：audioQueue.service.ts 无 destroy，story-session.ts 中 destroy() 不调用 audioManager.destroy()

- [ ] **Step 2: 检查是否还有 destroyed 引用**

```bash
grep -rn "this\.destroyed" services/audioQueue.service.ts
```
预期：无结果

- [ ] **Step 3: 运行全量测试最终确认**

Run: `npx vitest run`
预期：通过

- [ ] **Step 4: 最终提交**

```bash
git add -A
git commit -m "refactor: AudioQueueManager singleton - eliminate bgAudioManager event leak

- AudioQueueManager now owned by StorySessionManager (created once)
- StorySession receives shared instance via config, calls reset() on destroy
- bgAudioManager handlers bound once, never rebound
- onFirstAudioReady uses firstAudioReadyFired flag (resilient to isPlaying pollution)
- Removes destroy()/destroyed pattern from AudioQueueManager"
```
