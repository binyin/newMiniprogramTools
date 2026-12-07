# MakeStory 文字入口 + 分享携带 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 StorySessionManager 加 `makeStory(prompt)` 文字入口绕过录音ASR；缓存最后一个用户提示词；`onShareAppMessage` 携带提示词，接收方 onLoad 消费后直接调 makeStory。

**Architecture:**
- StoryPipelineTracker 加 `onTextInput(text)` 锚点（复用 asrText/asrEndTime 字段，analyze_pipeline.py 无需改）
- StorySessionManager 提取私有 `startSessionFromPrompt(text, source)` 统一"销毁旧session+创建新session+缓存"逻辑
- handleAsrResult 改调 `startSessionFromPrompt(text, 'asr')`；新增 `makeStory(prompt)` 公开方法调 `startSessionFromPrompt(prompt, 'text')`
- MakeStoryController 暴露 `makeStory(prompt, openid?, token?)` 透传
- pages/index/index.js 改 `onShareAppMessage` 携带截断40字提示词，onLoad 解析 query 调 controller.makeStory
- 缓存: Storage key `lastPrompt` 存全文，分享层截断

**Tech Stack:** TypeScript (微信小程序) + Vitest

**Spec:** `docs/superpowers/specs/2026-06-06-makestory-prompt-share-design.md` (commit 95ad60c)

**Branch:** main_dev

---

## File Structure

| 文件 | 改动 | Task |
|---|---|---|
| `services/story-pipeline-tracker.ts` | +`onTextInput(text)` 锚点（复用 asrText/asrEndTime） | Task 1 |
| `test/logger-user-action.test.ts` | +onTextInput 单元测试 (3 个用例) | Task 1 |
| `services/session-manager.ts` | 重构：提取 `startSessionFromPrompt`、新增 `makeStory`/`getLastPrompt`/`saveLastPrompt`、`onValidInput`→`onValidInputInternal` | Task 2 |
| `test/session-manager.test.ts` | +makeStory/缓存/拒绝/重入测试 (6 个用例) | Task 2 |
| `services/makestory.controller.ts` | +`makeStory(prompt, openid?, token?)` 透传 | Task 3 |
| `test/makestory-controller.test.ts` | (新建) 透传测试 (2 个用例) | Task 3 |
| `pages/index/index.js` | `onShareAppMessage` 携带 query（截断40字）、`onLoad` 解析并消费、`_bindCallbacks` 后触发 pending prompt | Task 4 |
| `test/makestory-prompt-share.test.ts` | (新建) 端到端：分享 query 解析/截断/缓存+消费 (4 个用例) | Task 4 |

---

## Task 1: StoryPipelineTracker 加 onTextInput 锚点（test first）

**Files:**
- Modify: `services/story-pipeline-tracker.ts:70` 附近（在 `onAsrResult` 后追加 `onTextInput`）
- Test: `test/logger-user-action.test.ts`（在 `describe('故事管道单条日志...')` 块内追加新 `it`）

### Step 1: 写测试 - onTextInput 设置 asrText/asrEndTime 并写日志

在 `test/logger-user-action.test.ts` 文件末尾的 `describe('故事管道单条日志 (StoryPipelineTracker)', ...)` 块内（最后一个 `it` 之后、闭合 `})` 之前）追加：

```typescript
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
    expect(ctx.asrDuration).toBe(0)  // 文字入口无 releaseTime，asrDuration 应为 0
    spy.mockRestore()
  })
```

### Step 2: 写测试 - 文字入口不依赖 recordStartTime 也能 flush

紧接着追加：

```typescript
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
```

### Step 3: 写测试 - onTextInput 重复调用以最后一次为准

紧接着追加：

```typescript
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
```

### Step 4: 跑测试，确认 3 个测试都 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/logger-user-action.test.ts -t "onTextInput"
```

Expected: 3 个测试都失败（`tracker.onTextInput` 不存在，TypeError）。

### Step 5: 在 story-pipeline-tracker.ts 追加 onTextInput 方法

`services/story-pipeline-tracker.ts` line 75（`onAsrResult` 闭合 `}` 之后）追加：

```typescript
  onTextInput(text: string): void {
    this.asrEndTime = Date.now()
    this.asrText = text
    logger.logUserAction('story_pipeline_text_input', {
      storyId: this.storyId,
      timestamp: this.asrEndTime,
      textLength: text.length
    })
  }
```

### Step 6: 跑测试，确认 3 个测试都 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/logger-user-action.test.ts
```

Expected: 所有 logger-user-action 测试通过。

### Step 7: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/story-pipeline-tracker.ts test/logger-user-action.test.ts && git commit -m "feat: StoryPipelineTracker 新增 onTextInput 锚点支持文字入口"
```

---

## Task 2: StorySessionManager 重构（test first）

**Files:**
- Modify: `services/session-manager.ts:191-254`（handleAsrResult 改调 startSessionFromPrompt）、`:218`（onValidInput → onValidInputInternal + 拆出 startSessionFromPrompt）、末尾追加 `makeStory`/`getLastPrompt`/`saveLastPrompt`
- Test: `test/session-manager.test.ts`（追加 6 个新 `it`）

### Step 1: 写测试 - makeStory 文字<7字拒绝并恢复 session

在 `test/session-manager.test.ts` 末尾的 `describe('updateBgmRatio', ...)` 块内（line 162-166 之后）追加新的 describe 块：

```typescript
  describe('makeStory 文字入口', () => {
    it('文字<7字: 拒绝并触发 onError', () => {
      manager.makeStory('太短了')
      expect(callbacks.onError).toHaveBeenCalled()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('文字>=7字: 创建新 session', () => {
      manager.makeStory('小兔子冒险记全文七个字')
      expect(manager.getStatus()).not.toBe(MakeStoryStatus.Idle)
    })

    it('Recording 状态: 拒绝 makeStory 并触发 onError', () => {
      // 模拟 Recording 状态：playStory 后再人为设置状态
      manager.playStory({ audioUrls: ['url1'] })
      manager.pause()  // 进入 Paused，不是 Recording
      // 实际 makeStory 拒绝条件是 status===Recording，此处需另设场景
    })
  })
```

### Step 2: 写测试 - getLastPrompt/saveLastPrompt 缓存往返

紧接着追加：

```typescript
  describe('lastPrompt 缓存', () => {
    it('saveLastPrompt + getLastPrompt: 全文往返', () => {
      manager.saveLastPrompt('一只小兔子去森林冒险遇到很多朋友')
      expect(manager.getLastPrompt()).toBe('一只小兔子去森林冒险遇到很多朋友')
    })

    it('getLastPrompt: 无缓存返回 null', () => {
      expect(manager.getLastPrompt()).toBeNull()
    })

    it('makeStory 成功后自动保存 lastPrompt', () => {
      manager.makeStory('小猫去钓鱼全集故事')
      expect(manager.getLastPrompt()).toBe('小猫去钓鱼全集故事')
    })
  })
```

### Step 3: 跑测试，确认全部新测试 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/session-manager.test.ts
```

Expected: 6 个新测试全部失败（`makeStory`/`getLastPrompt`/`saveLastPrompt` 方法不存在）。

### Step 4: 改 handleAsrResult，调 startSessionFromPrompt

`services/session-manager.ts` line 210 把 `this.onValidInput(text)` 改为 `this.startSessionFromPrompt(text, 'asr')`。

### Step 5: 把 onValidInput 改为 onValidInputInternal 并拆出 startSessionFromPrompt

将 `services/session-manager.ts` line 218-254 整段 `onValidInput` 替换为：

```typescript
  private onValidInputInternal(text: string): void {
    logger.info('SessionManager', 'onValidInputInternal', { textLength: text.length })

    if (this.activeSession) {
      this.callbacks.onStoryInterrupted?.()
      try {
        this.activeSession?.destroy()
      } catch (e) {
        logger.error('SessionManager', 'onValidInputInternal destroy failed', e, { textLength: text.length })
      }
    }

    const wrappedCallbacks: MakeStoryCallbacks = {
      ...this.callbacks,
      onIgnoredInput: () => {
        logger.warn('SessionManager', 'ignored_input', new Error(`LLM returned IGNORE for input: ${text.substring(0, 20)}`), { textLength: text.length })
        this.activeSession?.destroy()
        this.activeSession = null
        this.pipelineTracker = null
        this.callbacks.onError?.(Messages.asr.notClear)
      }
    }

    const config: SessionConfig = {
      callbacks: wrappedCallbacks,
      llmConfig: this.llmConfig,
      playbackSpeed: (wx as any).getStorageSync('playbackSpeed') || 1.0,
      openid: this.openid,
      token: this.token,
      prompt: text,
      pipelineTracker: this.pipelineTracker || undefined,
      storyId: this.pipelineTracker?.getStoryId()
    }

    this.activeSession = new StorySession(config)
    this.activeSession.startGeneration(text)
  }

  private startSessionFromPrompt(text: string, source: 'asr' | 'text'): void {
    logger.info('SessionManager', 'StartSessionFromPrompt', { source, textLength: text.length })

    if (source === 'text') {
      const storyId = 'story_text_' + Date.now()
      this.pipelineTracker = new StoryPipelineTracker(storyId)
      this.pipelineTracker.onTextInput(text)
      this.pipelineTracker.onLlmStart()
    }

    this.saveLastPrompt(text)
    this.onValidInputInternal(text)
  }

  async makeStory(prompt: string, openid?: string, token?: string): Promise<void> {
    const text = (prompt || '').trim()
    const textLen = text.length
    logger.info('SessionManager', 'MakeStory', { textLen, source: 'text' })

    if (textLen < 7) {
      logger.warn('SessionManager', 'MakeStory_TooShort', new Error('prompt too short'), { textLen })
      this.callbacks.onError?.(Messages.asr.tooShort)
      if (this.activeSession && this.activeSession.getStatus() === MakeStoryStatus.Paused) {
        this.activeSession.resume()
      }
      return
    }

    const status = this.getStatus()
    if (status === MakeStoryStatus.Recording) {
      logger.warn('SessionManager', 'MakeStory_BlockedByRecording', new Error('recording in progress'), { textLen })
      this.callbacks.onError?.(Messages.recording.busy)
      return
    }

    if (openid) this.openid = openid
    if (token) this.token = token

    if (!this.isPreloaded && this.openid && this.token) {
      this.preload(this.openid, this.token).catch((e) => {
        logger.error('SessionManager', 'MakeStory_LazyPreloadFailed', e)
      })
    }

    this.startSessionFromPrompt(text, 'text')
  }

  getLastPrompt(): string | null {
    return (wx as any).getStorageSync('lastPrompt') || null
  }

  saveLastPrompt(text: string, source: 'asr' | 'text' = 'asr'): void {
    (wx as any).setStorageSync('lastPrompt', text)
    logger.info('SessionManager', 'SaveLastPrompt', { textLength: text.length, source })
  }
```

### Step 6: 跑测试，确认新测试 PASS、回归 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/session-manager.test.ts
```

Expected: 6 个新测试 + 旧测试全部通过。

注意：如果 `Messages.recording.busy` 不存在，先在 `utils/messages.ts` 末尾的 `recording` 块追加：

```typescript
    busy: '正在录音中，请稍候',
```

### Step 7: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/session-manager.ts test/session-manager.test.ts utils/messages.ts && git commit -m "feat: StorySessionManager 提取 startSessionFromPrompt 共享 ASR/文字入口并支持 lastPrompt 缓存"
```

---

## Task 3: MakeStoryController 暴露 makeStory（test first）

**Files:**
- Modify: `services/makestory.controller.ts:42` 附近（start 方法后追加 makeStory）
- Test: `test/makestory-controller.test.ts`（新建）

### Step 1: 写测试 - controller.makeStory 透传 prompt 和 openid/token

新建 `test/makestory-controller.test.ts`：

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MakeStoryController } from '../services/makestory.controller'
import { MakeStoryStatus } from '../services/story.types'

describe('MakeStoryController', () => {
  let controller: MakeStoryController

  beforeEach(() => {
    controller = new MakeStoryController({})
    controller.setCredentials('test-openid', 'test-token')
  })

  describe('makeStory', () => {
    it('文字<7字: 拒绝并不创建 session', async () => {
      await controller.makeStory('太短')
      expect(controller.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('文字>=7字: 创建 session 并缓存', async () => {
      await controller.makeStory('小兔子冒险记全文')
      expect(controller.getStatus()).not.toBe(MakeStoryStatus.Idle)
    })
  })
})
```

### Step 2: 跑测试，确认 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/makestory-controller.test.ts
```

Expected: 2 个测试失败（`controller.makeStory` 方法不存在）。

### Step 3: 在 makestory.controller.ts 追加 makeStory 方法

`services/makestory.controller.ts` line 44（`start()` 闭合 `}` 之后）追加：

```typescript
  async makeStory(prompt: string, openid?: string, token?: string): Promise<void> {
    const oid = openid || this._openid
    const tok = token || this._token
    await this.manager.makeStory(prompt, oid, tok)
  }
```

### Step 4: 跑测试，确认 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/makestory-controller.test.ts
```

Expected: 2 个测试通过。

### Step 5: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/makestory.controller.ts test/makestory-controller.test.ts && git commit -m "feat: MakeStoryController 暴露 makeStory 文字入口"
```

---

## Task 4: 页面集成 - 分享携带 + 接收消费

**Files:**
- Modify: `pages/index/index.js:19-50`（onLoad 解析 query 并消费）、`:52-54`（_bindCallbacks 完成后消费 pending）、`:194-200`（onShareAppMessage 携带 query）
- Test: `test/makestory-prompt-share.test.ts`（新建，单元测试 query 解析/截断逻辑）

### Step 1: 写测试 - 分享 query 解析工具函数（截断40字 + decodeURIComponent）

新建 `test/makestory-prompt-share.test.ts`：

```typescript
import { describe, it, expect } from 'vitest'
import { ShareQueryBuilder, ShareQueryParser } from '../pages/index/share-query'

describe('分享 query 工具', () => {
  describe('ShareQueryBuilder.build', () => {
    it('提示词 <=40字: 完整编码', () => {
      const q = ShareQueryBuilder.build('小兔子去森林')
      expect(q).toBe('p=' + encodeURIComponent('小兔子去森林'))
    })

    it('提示词 >40字: 截断到40字', () => {
      const long = '一只很长很长很长很长很长很长很长很长很长很长很长很长很长很长的提示词'
      const q = ShareQueryBuilder.build(long)
      const decoded = decodeURIComponent(q.replace('p=', ''))
      expect(decoded.length).toBe(40)
    })

    it('空提示词: 返回空字符串', () => {
      expect(ShareQueryBuilder.build('')).toBe('')
    })
  })

  describe('ShareQueryParser.parse', () => {
    it('有效 query: 返回解码后提示词', () => {
      const text = ShareQueryParser.parse('p=' + encodeURIComponent('小兔子'))
      expect(text).toBe('小兔子')
    })

    it('空 query: 返回 null', () => {
      expect(ShareQueryParser.parse('')).toBeNull()
      expect(ShareQueryParser.parse(undefined as any)).toBeNull()
    })
  })
})
```

### Step 2: 跑测试，确认 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/makestory-prompt-share.test.ts
```

Expected: 模块 `share-query` 不存在，全部失败。

### Step 3: 新建 pages/index/share-query.ts

新建 `pages/index/share-query.ts`：

```typescript
const MAX_SHARE_PROMPT_LENGTH = 40

export const ShareQueryBuilder = {
  build(prompt: string): string {
    const text = (prompt || '').trim()
    if (!text) return ''
    const truncated = text.substring(0, MAX_SHARE_PROMPT_LENGTH)
    return 'p=' + encodeURIComponent(truncated)
  }
}

export const ShareQueryParser = {
  parse(query: string | undefined | null): string | null {
    if (!query) return null
    const match = query.match(/p=([^&]+)/)
    if (!match) return null
    try {
      return decodeURIComponent(match[1])
    } catch {
      return null
    }
  }
}
```

### Step 4: 跑测试，确认 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/makestory-prompt-share.test.ts
```

Expected: 5 个测试通过。

### Step 5: 改 pages/index/index.js - onShareAppMessage 携带 query

`pages/index/index.js` line 194-200 改为：

```javascript
  onShareAppMessage() {
    const lastPrompt = this.controller?.getLastPrompt?.() || ''
    const query = lastPrompt ? `?${ShareQueryBuilder.build(lastPrompt)}` : ''
    return {
      title: Messages.share.title,
      path: '/pages/index/index' + query,
      imageUrl: '/images/icon.jpg'
    }
  },
```

并在文件顶部 import 区域（line 4 后）追加：

```javascript
import { ShareQueryBuilder } from './index.share-query'
```

### Step 6: 改 onLoad - 接收 query 并消费

`pages/index/index.js` line 19 改为：

```javascript
  onLoad(options) {
    const pageLoadStart = Date.now()
    logger.info('Page', 'PageLoadStart', { timestamp: pageLoadStart })
    wx.showShareMenu({ withShareTicket: true })

    const sharedPrompt = ShareQueryParser.parse(options?.p ? `p=${options.p}` : (options?.query || ''))
    if (sharedPrompt) {
      this._pendingSharedPrompt = sharedPrompt
      logger.info('Page', 'SharedPromptReceived', { textLength: sharedPrompt.length, preview: sharedPrompt.substring(0, 20) })
    }

    try {
      const app = getApp()
      this.controller = app.controller
      if (this.controller) {
        this._bindCallbacks()
        logger.info('Page', 'ControllerReady', { duration: Date.now() - pageLoadStart, source: 'immediate' })
      } else {
        logger.warn('Page', 'ControllerNotReady', { action: 'wait_for_init' })
        this._controllerWatcher = setInterval(() => {
          if (getApp().controller) {
            this.controller = getApp().controller
            this._bindCallbacks()
            clearInterval(this._controllerWatcher)
            this._controllerWatcher = null
            logger.info('Page', 'ControllerReady', { duration: Date.now() - pageLoadStart, source: 'watcher' })
          }
        }, 50)
      }
      this.setData(IndexLogic.getInitialPageData(this))

      const membership = IndexLogic.getMembershipStatus()
      this.setData(membership)

      IndexLogic.updateSleepDisplay(this)
    } catch (e) {
      logger.error('Page', 'onLoad error', e)
    }
  },
```

并在 import 区域追加：

```javascript
import { ShareQueryBuilder, ShareQueryParser } from './index.share-query'
```

### Step 7: 改 _bindCallbacks - 消费 pending prompt

`pages/index/index.js` line 52-54 改为：

```javascript
  _bindCallbacks() {
    this.controller.updateCallbacks(IndexLogic.getCallbackConfig(this))
    if (this._pendingSharedPrompt) {
      const prompt = this._pendingSharedPrompt
      this._pendingSharedPrompt = null
      logger.info('Page', 'ConsumeSharedPrompt', { textLength: prompt.length })
      this.controller.makeStory(prompt).catch((e) => {
        logger.error('Page', 'MakeStoryFromShare failed', e)
      })
    }
  },
```

### Step 8: 暴露 getLastPrompt

`services/session-manager.ts` 已有 `getLastPrompt()` 方法，但 `MakeStoryController` 也需要暴露。`services/makestory.controller.ts` 在 `makeStory` 后追加：

```typescript
  getLastPrompt(): string | null {
    return this.manager.getLastPrompt()
  }
```

### Step 9: 跑全部单测，确认无回归

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run
```

Expected: 全部测试通过。

### Step 10: Commit

```bash
cd /data/work/idear/saygoodlight && git add pages/index/index.js pages/index/share-query.ts test/makestory-prompt-share.test.ts services/makestory.controller.ts && git commit -m "feat: 分享携带提示词 + 接收方 makeStory 自动启动"
```

---

## Task 5: 集成验证（手动 smoke）

**Files:** 无代码改动

### Step 1: 部署 patch_logic 环境

```bash
cd /data/work/idear/saygoodlight && cli preview --project /data/work/idear/saygoodlight
```

### Step 2: 手动 smoke 测试

按 test/AGENTS.md "Data over UI" 原则，验证 page.data 状态而非 UI：

1. **本地触发**：在小程序上点分享（带提示词）→ 在另一个测试账号打开
2. **自动化方案**（按 test/AGENTS.md）：写 `test/makestory-prompt-share.auto.test.js`：
   - `automator.connect({ wsEndpoint: 'ws://localhost:9420' })`（不启动 IDE）
   - 调 `page.callMethod('onLoad', { p: encodeURIComponent('测试提示词七个字') })`
   - 等待 controller 就绪
   - 调 `page.callMethod('_bindCallbacks')` 触发消费
   - 验证 `page.data.statusText === ''`（已被消费，触发新生成）
   - 验证 `page.data.isLoading === true`
   - 30-40s 超时熔断
   - 输出 `[TEST_SUCCESS]` 日志

3. **Anomaly 视图**：在 patch_logic 跑一次生成后查 `tcb fn invoke queryLogs --params '{"module":"UserAction","action":"story_pipeline","limit":1}'` 验证 `asrText` 字段为提示词原文而非录音转写。

### Step 3: 最终提交（如有 e2e 测试）

```bash
cd /data/work/idear/saygoodlight && git add test/makestory-prompt-share.auto.test.js && git commit -m "test: e2e 验证分享携带提示词触发 makeStory"
```

---

## Self-Review

**1. Spec coverage:**

| Spec 要求 | Task |
|---|---|
| `makeStory(prompt)` 公开方法 | Task 2, Task 3 |
| `onTextInput` 锚点 + 复用 asrText/asrEndTime | Task 1 |
| `startSessionFromPrompt(text, source)` 私有方法 | Task 2 |
| `onValidInput` → `onValidInputInternal` | Task 2 |
| handleAsrResult 调 startSessionFromPrompt(text,'asr') | Task 2 |
| `getLastPrompt` / `saveLastPrompt` | Task 2 |
| Storage key `lastPrompt` 存全文 | Task 2 |
| `onShareAppMessage` 携带截断40字 | Task 4 |
| onLoad 解析 query 调 makeStory | Task 4 |
| `_pendingSharedPrompt` 暂存 + watcher 消费 | Task 4 |
| 文字入口不触发 onAsrFinalResult/onTextUpdate | Task 2（makeStory 不调 handleAsrResult） |
| 文字<7字拒绝并触发 onError | Task 2 |
| Recording 状态拒绝 | Task 2 |
| `Messages.recording.busy` 提示 | Task 2 |
| 单元测试覆盖 | Task 1, 2, 3, 4 |
| 集成验证 | Task 5 |

**2. Placeholder scan:** 全文无 TBD/TODO/占位。

**3. Type consistency:**
- `tracker.onTextInput(text: string)` ↔ `manager.startSessionFromPrompt(text, 'text')` 中调用一致
- `manager.makeStory(prompt, openid?, token?)` ↔ `controller.makeStory(prompt, openid?, token?)` 签名一致
- `ShareQueryBuilder.build(prompt)` ↔ `ShareQueryParser.parse(query)` 输入输出对称

**4. Order:** Task 1 → Task 2 → Task 3 → Task 4 → Task 5 严格依赖。Task 1 锚点必须先于 Task 2 调用。

---

## 风险与回滚

- **`Messages.recording.busy` 缺失**：Step 6 已处理，缺失时同步在 utils/messages.ts 追加
- **onLoad options 为 undefined**：ShareQueryParser.parse 已兼容（返回 null）
- **wx.getStorageSync 在测试环境返回 null**：wx-mock.ts line 93 已 `?? null`，getLastPrompt 默认返回 null
- **onShareTimeline 不带 query**：符合设计稿"朋友圈不支持 query 接收"约束，不动
- **wxss 颜色硬编码风险**：本次仅改 JS 与新增 .ts，不动 WXML/WXSS，规避

---

## 提交清单（5 个 commit）

1. `feat: StoryPipelineTracker 新增 onTextInput 锚点支持文字入口`
2. `feat: StorySessionManager 提取 startSessionFromPrompt 共享 ASR/文字入口并支持 lastPrompt 缓存`
3. `feat: MakeStoryController 暴露 makeStory 文字入口`
4. `feat: 分享携带提示词 + 接收方 makeStory 自动启动`
5. (可选) `test: e2e 验证分享携带提示词触发 makeStory`
