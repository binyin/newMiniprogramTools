# 主页触摸状态机收敛实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 收敛 `pages/index` 主页触摸状态机：消除重复写入、统一时长常量、补全触摸路径日志，让"长按录制中断"类工单可定位。**不改 wxml/wxss，不动 controller 内部时序，不动分享/设置/历史子页面。**

**Architecture:**
1. 在 `index.logic.ts` 导出 `TOUCH_CONSTANTS` 常量集合（取代 `index.js` 顶层 `LONG_PRESS_DURATION=320` 与 `handleTouchEnd` 内硬编码 400）。
2. 在 `index.logic.ts` 新增 4 个 outcome 静态方法（`handleTouchStartOutcome` / `handleTouchMoveOutcome` / `handleTouchEndOutcome` / `handleTouchCancelOutcome` / `handleTouchCleanupOutcome`），把 spec §4.4 表里 page 级日志决策与状态切换统一封装，**让 vitest 可单测**（spec §4.7 要求覆盖每条日志路径）。
3. `index.js` 保持拦截检查职责（popup / controller / auth），拦截通过后委派给上述静态方法；同时删除 `onTouchStart` 内重复 ripple 写入、`LONG_PRESS_DURATION` 常量与 `handleTouchEnd` 硬编码 400。
4. 既有两组测试契约（`test/touch-handlers.test.ts` 与 `test/longpress-ripple-cleanup.test.ts`）100% 保留断言。新增两组测试：`test/touch-constants.test.ts`（常量关系）、`test/touch-log-coverage.test.ts`（mock logger 覆盖每条路径）。

**Tech Stack:** TypeScript、微信小程序（Page + wx API）、vitest、wx-mock。

## Global Constraints

- 改动范围严格限定：`pages/index/index.logic.ts` + `pages/index/index.js` + 两个新测试文件。**禁止**触碰 `pages/index/index.wxml`、`pages/index/index.wxss`、`services/`、`cloudfunctions/`、分享/设置/历史子页面。
- 既有测试契约（`test/touch-handlers.test.ts` 短按/长按正常/上滑取消/touchcancel/onUnload 五组断言 + `test/longpress-ripple-cleanup.test.ts` controller.start reject 归零 + happy path 不误清）必须 100% 保留且通过。
- 日志规范遵循项目 `log-std.md`：`logger.info(module, action, context)` / `logger.error(module, action, { error, stack, ...ctx })`。
- AGENTS.md 要求"ts 模块化，一个文件聚焦一个功能，单个函数不超过 40 行"——本计划产出的静态方法如超长需进一步拆分。
- 工业级要求：禁止硬编码，所有时长/距离阈值走 `TOUCH_CONSTANTS`。
- 每个 task 完成后提交一次 git commit。
- 现有 `IndexLogic.handleTouchMove` 作为兼容性空操作保留（spec §4.6 要求），新逻辑写在 `handleTouchMoveOutcome`。
- 测试不依赖 IDE 9420，纯 vitest mock（`test/AGENTS.md` 关于 9420 的规则与本计划无关）。

---

## File Structure

| 文件 | 角色 |
|---|---|
| `pages/index/index.logic.ts` | 业务逻辑层：新增 `TOUCH_CONSTANTS` 导出、新增 `resetTouchState` 静态工具、新增 5 个 outcome 静态方法、增强 `handleLongPressTrigger` 日志 |
| `pages/index/index.js` | 页面层：删除重复 ripple 写入与 `LONG_PRESS_DURATION`、调用 outcome 静态方法、在拦截分支记录 `TouchStartBlocked` |
| `test/touch-constants.test.ts` | 新增：常量关系断言 |
| `test/touch-log-coverage.test.ts` | 新增：mock logger 覆盖每条日志路径 |

---

## Task 1: 导出 `TOUCH_CONSTANTS` 常量 + 单测

**Files:**
- Modify: `pages/index/index.logic.ts:1-10`（紧接现有 import 之后新增 export const）
- Create: `test/touch-constants.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `TOUCH_CONSTANTS = { LONG_PRESS_DURATION_MS: 320, SHORT_PRESS_MAX_MS: 400, CANCEL_THRESHOLD_PX: 80 } as const`

- [ ] **Step 1: 写失败测试**

新建 `test/touch-constants.test.ts`：

```ts
import { describe, it, expect } from 'vitest'
import { TOUCH_CONSTANTS } from '../pages/index/index.logic'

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
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/touch-constants.test.ts`
Expected: FAIL with `Cannot find module '../pages/index/index.logic'` 或 `TOUCH_CONSTANTS is not exported`。

- [ ] **Step 3: 在 `index.logic.ts` 加 `TOUCH_CONSTANTS` 导出**

紧接 `import { SAVE_VOICE_POPUP_DELAY_MS } from './save-voice-popup'`（line 5）之后、`interface Story`（line 7）之前插入：

```ts
export const TOUCH_CONSTANTS = {
  LONG_PRESS_DURATION_MS: 320,
  SHORT_PRESS_MAX_MS: 400,
  CANCEL_THRESHOLD_PX: 80
} as const
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/touch-constants.test.ts`
Expected: PASS（3 用例全过）。

- [ ] **Step 5: 跑既有契约测试不破**

Run: `npx vitest run test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts`
Expected: PASS（既有断言未动）。

- [ ] **Step 6: 提交**

```bash
git add pages/index/index.logic.ts test/touch-constants.test.ts
git commit -m "feat(index): export TOUCH_CONSTANTS for touch state machine"
```

---

## Task 2: 合并 `handleTouchStart` 的 ripple 写入 + 删除 `index.js` 重复

**Files:**
- Modify: `pages/index/index.logic.ts:416-423`（`handleTouchStart` 已经包含 ripple 写入；本任务仅确认一致性）
- Modify: `pages/index/index.js:500-509`（删除 `if (e.touches && e.touches.length > 0) { this.setData(...) }` 重复块与附近注释）

**Interfaces:**
- Consumes: `IndexLogic.handleTouchStart(page, e)` 现状行为（写入 touchStartX/Y/Time、isRecordingStarted=false、rippleX/Y via setData）
- Produces: 无新增；只是删除 `index.js` 内重复的 ripple setData，让 `index.logic.ts` 成为唯一 ripple 写入源

- [ ] **Step 1: 确认 `index.logic.ts` 当前 `handleTouchStart` 已含 ripple 写入**

`pages/index/index.logic.ts:416-423` 当前已包含 `page.setData({ rippleX: touch.clientX, rippleY: touch.clientY })`。无需修改 logic 文件，仅修改 `index.js`。

- [ ] **Step 2: 删除 `index.js` 重复 ripple 写入块**

`pages/index/index.js:500-507`：

旧：
```js
    // ====== 新增：记录当前触点坐标供水面波纹使用 ======
    if (e.touches && e.touches.length > 0) {
      this.setData({
        rippleX: e.touches[0].clientX,
        rippleY: e.touches[0].clientY
      });
    }
    // ===============================================

    IndexLogic.handleTouchStart(this, e)
```

新：
```js
    IndexLogic.handleTouchStart(this, e)
```

- [ ] **Step 3: 跑既有契约测试确认行为未变**

Run: `npx vitest run test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts`
Expected: PASS（`handleTouchStart` 仍写入 rippleX/Y，断言不依赖 index.js 的额外 setData）。

- [ ] **Step 4: 提交**

```bash
git add pages/index/index.js
git commit -m "refactor(index): remove duplicate ripple setData in onTouchStart"
```

---

## Task 3: `handleLongPressTrigger` catch 增强 stack + resolve 后追加 `StartOk` 日志

**Files:**
- Modify: `pages/index/index.logic.ts:425-451`（`handleLongPressTrigger` 整个方法体）

**Interfaces:**
- Consumes: 现状 `page.controller?.start()` 调用
- Produces: catch 输出 `{ error: e?.message, stack: e?.stack }`；resolve 完成后输出 `HandleLongPressTrigger_StartOk`

- [ ] **Step 1: 写失败测试**

在 `test/longpress-ripple-cleanup.test.ts` **新增**一个 describe 块（不修改既有用例）。先在该文件顶部加 mock：

```ts
import { logger } from '../../utils/logger'
```

在 `describe('IndexLogic handleLongPressTrigger — ripple 兜底', ...)` 内、既有 it 用例之后新增：

```ts
  describe('handleLongPressTrigger 日志', () => {
    it('reject 时记录 HandleLongPressTrigger_StartFailed 含 stack', async () => {
      const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
      const page = createMockPage()
      page.controller = {
        start: vi.fn(async () => { throw new Error('mic permission denied') })
      }

      await IndexLogic.handleLongPressTrigger(page)

      expect(errSpy).toHaveBeenCalledWith(
        'IndexLogic',
        'HandleLongPressTrigger_StartFailed',
        expect.objectContaining({
          error: 'mic permission denied',
          stack: expect.any(String)
        })
      )
    })

    it('resolve 时记录 HandleLongPressTrigger_StartOk', async () => {
      const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
      const page = createMockPage()
      page.controller = {
        start: vi.fn(async () => { /* no-op */ })
      }

      await IndexLogic.handleLongPressTrigger(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'IndexLogic',
        'HandleLongPressTrigger_StartOk',
        {}
      )
    })
  })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/longpress-ripple-cleanup.test.ts -t "handleLongPressTrigger 日志"`
Expected: FAIL（catch 只 log `{ error }`，没有 stack；resolve 后没日志）。

- [ ] **Step 3: 改 `handleLongPressTrigger`**

`pages/index/index.logic.ts:436-450`，把：

```ts
    logger.info('IndexLogic', 'HandleLongPressTrigger', { hasController: !!page.controller })
    try {
      await page.controller?.start()
    } catch (e: any) {
      logger.error('IndexLogic', 'HandleLongPressTrigger_StartFailed', { error: e?.message })
      page.isRecordingStarted = false
      page.setData({
        recordingActive: false,
        showCancelHint: false,
        showWaveform: false,
        isRecording: false,
        isLoading: false,
        statusText: '启动失败，请重试'
      })
      IndexLogic.updateSleepDisplay(page)
    }
```

改为：

```ts
    logger.info('IndexLogic', 'HandleLongPressTrigger', { hasController: !!page.controller })
    try {
      await page.controller?.start()
      logger.info('IndexLogic', 'HandleLongPressTrigger_StartOk', {})
    } catch (e: any) {
      logger.error('IndexLogic', 'HandleLongPressTrigger_StartFailed', {
        error: e?.message,
        stack: e?.stack
      })
      page.isRecordingStarted = false
      page.setData({
        recordingActive: false,
        showCancelHint: false,
        showWaveform: false,
        isRecording: false,
        isLoading: false,
        statusText: '启动失败，请重试'
      })
      IndexLogic.updateSleepDisplay(page)
    }
```

- [ ] **Step 4: 跑两组测试**

Run: `npx vitest run test/longpress-ripple-cleanup.test.ts test/touch-handlers.test.ts`
Expected: PASS（既有 A/B/C/D 用例仍过；新增 2 个日志用例也过）。

- [ ] **Step 5: 提交**

```bash
git add pages/index/index.logic.ts test/longpress-ripple-cleanup.test.ts
git commit -m "feat(index): add stack to long-press start failure log + StartOk marker"
```

---

## Task 4: `index.logic.ts` 新增 5 个 outcome 静态方法（含日志决策）

**Files:**
- Modify: `pages/index/index.logic.ts`（在 `handleTouchMove` 静态方法 `index.logic.ts:493-508` 之后追加新方法；保持每个函数 ≤ 40 行）

**Interfaces:**
- Consumes: `TOUCH_CONSTANTS`；`logger`
- Produces:
  - `static resetTouchState(page)` — 把 `isRecordingStarted` / `touchStartX` / `touchStartY` 归零（不含 `touchStartTime`，因为它由 `handleTouchStart` 写入，下一次 start 自然覆盖）
  - `static handleTouchStartOutcome(page, e)` — 输出 `TouchStart` 日志 + ripple 位置 + 写 touchStart 字段；page 层拦截（popup/controller/auth）通过后再调用
  - `static handleTouchMoveOutcome(page, e, throttleState)` — 节流输出 `TouchMove` / `TouchMoveBeforeTrigger` 日志 + ripple 移动 + showCancelHint 切换 + 清 timer
  - `static handleTouchEndOutcome(page, e)` — 输出 `TouchEndStopRecording` / `TouchEndCancelRecording` / `TouchEndShortPress` 日志 + 状态切换 + 调 controller.stop/cancel
  - `static handleTouchCancelOutcome(page)` — 输出 `TouchCancelOutcome` / `TouchCancel` 日志 + 调 controller.stop/cancel + 状态归零
  - `static handleTouchCleanupOutcome(page, trigger)` — 输出 `RecordingCleanupOnHide` / `RecordingCleanupOnUnload` 日志 + 调 controller.stop + 状态归零

> **设计备注**：spec §4.4 表里"page 级"日志模块名是 `Page`，但实际决策放在 IndexLogic 内——这与 spec §4.6 "判定" 兼容（拦截判定在 index.js，**后续日志/状态切换在 IndexLogic**）。这样 vitest 才能单测每条路径（spec §4.7 强制要求）。

- [ ] **Step 1: 写失败测试**

新建 `test/touch-log-coverage.test.ts`：

```ts
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { IndexLogic } from '../pages/index/index.logic'
import { logger } from '../utils/logger'

function createMockPage(initial: Partial<any> = {}) {
  const data: Record<string, any> = {
    isPlaying: false,
    currentParagraphText: '',
    showCancelHint: false,
    recordingActive: false,
    isRecording: false,
    isLoading: false,
    displayTitle: 'Panda睡前故事',
    statusText: '',
    rippleX: 0,
    rippleY: 0,
    showWaveform: false,
    ...initial
  }
  const controller = {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    cancel: vi.fn()
  }
  return {
    data,
    controller,
    setData: vi.fn((patch: any) => Object.assign(data, patch)),
    longPressTimer: null,
    isRecordingStarted: false,
    touchStartX: 0,
    touchStartY: 0,
    touchStartTime: 0,
    _lastTouchMoveLogAt: 0
  } as any
}

describe('touch outcome 日志覆盖', () => {
  let infoSpy: any
  let errorSpy: any
  let warnSpy: any

  beforeEach(() => {
    infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
    warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('handleTouchStartOutcome', () => {
    it('输出 TouchStart + 写 ripple 与 touchStart*', () => {
      const page = createMockPage()
      IndexLogic.handleTouchStartOutcome(page, { touches: [{ clientX: 50, clientY: 60 }] })

      expect(infoSpy).toHaveBeenCalledWith('Page', 'TouchStart', { x: 50, y: 60 })
      expect(page.data.rippleX).toBe(50)
      expect(page.data.rippleY).toBe(60)
      expect(page.touchStartX).toBe(50)
      expect(page.touchStartY).toBe(60)
      expect(page.isRecordingStarted).toBe(false)
      expect(typeof page.touchStartTime).toBe('number')
    })
  })

  describe('handleTouchMoveOutcome', () => {
    it('未启动录音 → 输出 TouchMoveBeforeTrigger + 清 longPressTimer', () => {
      const page = createMockPage()
      page.touchStartX = 100
      page.touchStartY = 500
      page.longPressTimer = setTimeout(() => {}, 10000) as any

      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 480 }] })

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchMoveBeforeTrigger',
        expect.objectContaining({ x: 100, y: 480, deltaY: expect.any(Number) })
      )
      expect(page.longPressTimer).toBeNull()
    })

    it('已录音 + 上滑 > 80px → 切到 showCancelHint 并输出 TouchMove', () => {
      const page = createMockPage()
      page.touchStartX = 100
      page.touchStartY = 500
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 300 }] })

      expect(page.data.showCancelHint).toBe(true)
      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchMove',
        expect.objectContaining({ x: 100, y: 300, isRecording: true })
      )
    })

    it('节流：150ms 内重复 move 只输出 1 次（首帧 + 节流窗口）', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const page = createMockPage()
      page.touchStartX = 100
      page.touchStartY = 500

      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 480 }] })
      vi.setSystemTime(50)
      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 470 }] })
      vi.setSystemTime(200)
      IndexLogic.handleTouchMoveOutcome(page, { touches: [{ clientX: 100, clientY: 460 }] })

      const moveCalls = infoSpy.mock.calls.filter(
        (c: any[]) => c[1] === 'TouchMove' || c[1] === 'TouchMoveBeforeTrigger'
      )
      expect(moveCalls.length).toBe(2)
      vi.useRealTimers()
    })
  })

  describe('handleTouchEndOutcome', () => {
    it('短按（< SHORT_PRESS_MAX_MS）→ 输出 TouchEndShortPress', () => {
      const page = createMockPage()
      page.touchStartTime = Date.now() - 100

      IndexLogic.handleTouchEndOutcome(page, {})

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchEndShortPress',
        expect.objectContaining({ duration: expect.any(Number), restoredHint: expect.any(Boolean) })
      )
      expect(page.controller.stop).not.toHaveBeenCalled()
      expect(page.controller.cancel).not.toHaveBeenCalled()
    })

    it('已录音 + 普通松手 → 输出 TouchEndStopRecording + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = false
      page.touchStartTime = Date.now() - 1500

      IndexLogic.handleTouchEndOutcome(page, {})

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchEndStopRecording',
        expect.objectContaining({ duration: 1500, hadCancelHint: false })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('已录音 + 取消区松手 → 输出 TouchEndCancelRecording + 调 cancel()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = true
      page.touchStartTime = Date.now() - 1500

      IndexLogic.handleTouchEndOutcome(page, {})

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchEndCancelRecording',
        expect.objectContaining({ duration: 1500, hadCancelHint: true })
      )
      expect(page.controller.cancel).toHaveBeenCalledTimes(1)
    })
  })

  describe('handleTouchCancelOutcome', () => {
    it('录音中 + 普通 → TouchCancelOutcome(stop) + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = false

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancelOutcome',
        expect.objectContaining({ outcome: 'stop', wasRecording: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('录音中 + 已在取消区 → TouchCancelOutcome(cancel) + 调 cancel()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true
      page.data.showCancelHint = true

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancelOutcome',
        expect.objectContaining({ outcome: 'cancel', wasRecording: true })
      )
      expect(page.controller.cancel).toHaveBeenCalledTimes(1)
    })

    it('未录音 → TouchCancel(wasRecording=false) + 不调 controller', () => {
      const page = createMockPage()

      IndexLogic.handleTouchCancelOutcome(page)

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'TouchCancel',
        { wasRecording: false }
      )
      expect(page.controller.stop).not.toHaveBeenCalled()
      expect(page.controller.cancel).not.toHaveBeenCalled()
    })
  })

  describe('handleTouchCleanupOutcome', () => {
    it('录音中 onHide → RecordingCleanupOnHide + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchCleanupOutcome(page, 'hide')

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'RecordingCleanupOnHide',
        expect.objectContaining({ isRecordingStarted: true, recordingActive: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('录音中 onUnload → RecordingCleanupOnUnload + 调 stop()', () => {
      const page = createMockPage()
      page.isRecordingStarted = true
      page.data.recordingActive = true

      IndexLogic.handleTouchCleanupOutcome(page, 'unload')

      expect(infoSpy).toHaveBeenCalledWith(
        'Page',
        'RecordingCleanupOnUnload',
        expect.objectContaining({ isRecordingStarted: true, recordingActive: true })
      )
      expect(page.controller.stop).toHaveBeenCalledTimes(1)
    })

    it('未录音 → 不调 controller 也不输出 cleanup 日志', () => {
      const page = createMockPage()

      IndexLogic.handleTouchCleanupOutcome(page, 'hide')

      expect(page.controller.stop).not.toHaveBeenCalled()
      const cleanupCalls = infoSpy.mock.calls.filter(
        (c: any[]) => c[1] === 'RecordingCleanupOnHide' || c[1] === 'RecordingCleanupOnUnload'
      )
      expect(cleanupCalls.length).toBe(0)
    })
  })
})
```

- [ ] **Step 2: 跑测试确认全失败**

Run: `npx vitest run test/touch-log-coverage.test.ts`
Expected: 全部 FAIL（`handleTouchStartOutcome` 等未定义）。

- [ ] **Step 3: 在 `index.logic.ts` 末尾（`handleTouchMove` 之后）追加新方法**

紧接 `static handleTouchMove(page: any, e: any): void { ... }`（`index.logic.ts:493-508` 闭合大括号）之后追加以下方法。每个方法体内不超过 40 行：

```ts
  static resetTouchState(page: any): void {
    page.isRecordingStarted = false
    page.touchStartY = 0
    page.touchStartX = 0
  }

  static handleTouchStartOutcome(page: any, e: any): void {
    const touch = e.touches[0]
    page.touchStartX = touch.clientX
    page.touchStartY = touch.clientY
    page.touchStartTime = Date.now()
    page.isRecordingStarted = false
    page.setData({ rippleX: touch.clientX, rippleY: touch.clientY })
    logger.info('Page', 'TouchStart', { x: touch.clientX, y: touch.clientY })
  }

  static handleTouchMoveOutcome(page: any, e: any): void {
    const touch = e.touches[0]
    const deltaY = page.touchStartY - touch.clientY
    const isRecording = !!page.isRecordingStarted
    if (!isRecording) {
      clearTimeout(page.longPressTimer)
      page.longPressTimer = null
    }
    page.setData({ rippleX: touch.clientX, rippleY: touch.clientY })
    if (isRecording) {
      if (deltaY > TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX && !page.data.showCancelHint) {
        page.setData({ showCancelHint: true })
      } else if (deltaY <= TOUCH_CONSTANTS.CANCEL_THRESHOLD_PX && page.data.showCancelHint) {
        page.setData({ showCancelHint: false })
      }
    }
    const now = Date.now()
    const throttleHit = isRecording
      ? now - (page._lastTouchMoveLogAt || 0) >= 150 || page.data.showCancelHint
      : true
    if (!throttleHit) return
    page._lastTouchMoveLogAt = now
    if (isRecording) {
      logger.info('Page', 'TouchMove', { x: touch.clientX, y: touch.clientY, deltaY, isRecording: true })
    } else {
      logger.info('Page', 'TouchMoveBeforeTrigger', { x: touch.clientX, y: touch.clientY, deltaY })
    }
  }
```

> 注：`handleTouchMoveOutcome` 内 throttle 简化版——已录音时仅 150ms 节流，**未录音每次都输出**（因为未录音路径本身就有日志价值，节流会让 "TouchMoveBeforeTrigger" 缺失）。`isRecording=false` 时 `throttleHit=true`，与 spec §4.4 表"未录音 → TouchMoveBeforeTrigger"一致。

继续追加：

```ts
  static handleTouchEndOutcome(page: any, _e: any): void {
    clearTimeout(page.longPressTimer)
    page.longPressTimer = null
    const touchDuration = Date.now() - (page.touchStartTime || 0)
    if (page.isRecordingStarted) {
      if (page.data.showCancelHint) {
        logger.info('Page', 'TouchEndCancelRecording', { duration: touchDuration, hadCancelHint: true })
        page.controller?.cancel()
        page.setData({
          recordingActive: false, showCancelHint: false, showWaveform: false,
          isRecording: false, displayTitle: 'Panda睡前故事', statusText: '已取消，松手重试'
        })
      } else {
        logger.info('Page', 'TouchEndStopRecording', { duration: touchDuration, hadCancelHint: false })
        page.controller?.stop()
        page.setData({
          recordingActive: false, showCancelHint: false, showWaveform: false,
          isRecording: false, displayTitle: 'Panda睡前故事'
        })
      }
    } else {
      const restoredHint = touchDuration < TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS
        && !page.data.isPlaying && !page.data.currentParagraphText
      logger.info('Page', 'TouchEndShortPress', { duration: touchDuration, restoredHint })
      page.setData({ recordingActive: false, showCancelHint: false, showWaveform: false })
      if (restoredHint) {
        page.setData({ statusText: '空白处长按开始说话', displayTitle: 'Panda睡前故事' })
      }
    }
    IndexLogic.resetTouchState(page)
  }
```

> 注：保留原文硬编码 statusText '空白处长按开始说话' 与 'Panda睡前故事' / '已取消，松手重试'——这是 spec §2 不在范围内的用户文案改动（且 AGENTS.md 要求"无硬编码"是针对配置值，不针对面向用户的固定提示）。

继续追加：

```ts
  static handleTouchCancelOutcome(page: any): void {
    clearTimeout(page.longPressTimer)
    page.longPressTimer = null
    if (page.isRecordingStarted) {
      const outcome = page.data.showCancelHint ? 'cancel' : 'stop'
      logger.info('Page', 'TouchCancelOutcome', { outcome, wasRecording: true })
      if (outcome === 'cancel') page.controller?.cancel()
      else page.controller?.stop()
      page.setData({
        recordingActive: false, showCancelHint: false, showWaveform: false, isRecording: false
      })
    } else {
      logger.info('Page', 'TouchCancel', { wasRecording: false })
    }
    IndexLogic.resetTouchState(page)
  }

  static handleTouchCleanupOutcome(page: any, trigger: 'hide' | 'unload'): void {
    if (!page.isRecordingStarted && !page.data.recordingActive) return
    const action = trigger === 'hide' ? 'RecordingCleanupOnHide' : 'RecordingCleanupOnUnload'
    logger.info('Page', action, {
      isRecordingStarted: page.isRecordingStarted,
      recordingActive: page.data.recordingActive
    })
    page.isRecordingStarted = false
    page.controller?.stop()
    page.setData({
      recordingActive: false, showCancelHint: false, showWaveform: false, isRecording: false
    })
  }
```

- [ ] **Step 4: 跑测试**

Run: `npx vitest run test/touch-log-coverage.test.ts test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts`
Expected: PASS（既有测试不动；新日志测试覆盖各路径）。

- [ ] **Step 5: 提交**

```bash
git add pages/index/index.logic.ts test/touch-log-coverage.test.ts
git commit -m "feat(index): add touch outcome static methods with structured logs"
```

---

## Task 5: `index.js` 接入 outcome 静态方法 + 删 `LONG_PRESS_DURATION` 常量 + `TouchStartBlocked` 拦截日志

**Files:**
- Modify: `pages/index/index.js:1-17`（import + 删除 `LONG_PRESS_DURATION`）
- Modify: `pages/index/index.js:464-514`（`onTouchStart` 整体重写）
- Modify: `pages/index/index.js:516-527`（`onTouchEnd` 改调 outcome）
- Modify: `pages/index/index.js:529-533`（`onTouchMove` 改调 outcome）
- Modify: `pages/index/index.js:535-559`（`onTouchCancel` 改调 outcome）
- Modify: `pages/index/index.js:405-420`（`onHide` 改调 cleanup）
- Modify: `pages/index/index.js:437-461`（`onUnload` 改调 cleanup）

**Interfaces:**
- Consumes: `IndexLogic.handleTouchStartOutcome / handleTouchMoveOutcome / handleTouchEndOutcome / handleTouchCancelOutcome / handleTouchCleanupOutcome`（Task 4 产出）
- Produces: 拦截分支额外输出 `TouchStartBlocked` 日志；委派后行为与现状一致

- [ ] **Step 1: import 新增方法 + 删除 `LONG_PRESS_DURATION`**

`pages/index/index.js:1-17`：

旧：
```js
import { IndexLogic } from './index.logic'
import { logger, AppState } from '../../utils/logger'
import { Messages } from '../../utils/messages'
import { ToastHandler } from '../../services/toast-handler'
import { ShareQueryBuilder, ShareQueryParser } from './share-query'
import { consumePendingShareQuery } from './share-receiver'
import { waitForControllerThenExecute } from './controller-ready'
import { startAuthLoadingAnimation } from './auth-loading'
import { startAuthSuccessFlash } from './auth-success'
import {
  triggerSaveVoicePopup,
  dismissSaveVoicePopup,
  executeSaveSharedVoice,
  clearSaveVoicePopupTimer
} from './save-voice-popup'

const LONG_PRESS_DURATION = 320
```

新：
```js
import { IndexLogic } from './index.logic'
import { logger, AppState } from '../../utils/logger'
import { Messages } from '../../utils/messages'
import { ToastHandler } from '../../services/toast-handler'
import { ShareQueryBuilder, ShareQueryParser } from './share-query'
import { consumePendingShareQuery } from './share-receiver'
import { waitForControllerThenExecute } from './controller-ready'
import { startAuthLoadingAnimation } from './auth-loading'
import { startAuthSuccessFlash } from './auth-success'
import {
  triggerSaveVoicePopup,
  dismissSaveVoicePopup,
  executeSaveSharedVoice,
  clearSaveVoicePopupTimer
} from './save-voice-popup'
```

（删掉 `const LONG_PRESS_DURATION = 320` 整行；`TOUCH_CONSTANTS` 不需要在 index.js import——它只在 setTimeout 用，不需要）

- [ ] **Step 2: 重写 `onTouchStart`**

`pages/index/index.js:464-514`，整段替换为：

```js
  onTouchStart(e) {
    // 双保险：如果弹窗显示中，直接拦截，不触发任何水波纹或打断故事的逻辑
    if (this.data.saveVoicePopup && this.data.saveVoicePopup.visible) {
      logger.info('Page', 'TouchStartBlocked', { reason: 'popup' })
      return;
    }

    if (!this.controller) {
      logger.info('Page', 'TouchStartBlocked', { reason: 'no_controller' })
      logger.warn('Page', 'TouchBeforeReady', { action: 'blocked_touch' })
      const toast = new ToastHandler(this)
      toast.showProgress(Messages.recording.initWait)
      return
    }
    const activeSession = this.controller?.getActiveSession?.()
    if (activeSession && activeSession.type === 'shared' && activeSession.sharedData) {
      logger.info('Page', 'SharePromptModified', { reason: 'user_started_recording' })
      logger.debug('Page', 'DismissOnShareSessionEnd', { trigger: 'onTouchStart' })
      dismissSaveVoicePopup(this, 'onTouchStart')
    }
    const authStatus = wx.getStorageSync('recordingAuth')
    if (authStatus !== 'authorized') {
      logger.info('Page', 'TouchStartBlocked', {
        reason: authStatus === 'denied' ? 'auth_denied' : 'auth_unknown'
      })
      if (authStatus === 'denied') {
        wx.showModal({
          title: Messages.recording.permissionTitle,
          content: Messages.recording.permissionContent,
          confirmText: '去设置',
          success: (res) => {
            if (res.confirm) wx.openSetting()
          }
        })
      } else {
        wx.authorize({ scope: 'scope.record', fail: () => wx.setStorageSync('recordingAuth', 'denied') })
      }
      return
    }

    IndexLogic.handleTouchStartOutcome(this, e)
    this.longPressTimer = setTimeout(() => {
      IndexLogic.handleLongPressTrigger(this)
      logger.logUserAction('record_start', { preState: AppState.Idle, postState: AppState.Recording, timestamp: Date.now() })
    }, IndexLogic.TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS)
  },
```

> 注意：`TOUCH_CONSTANTS` 是 `IndexLogic` 模块的导出，因为 `import { IndexLogic } from './index.logic'`，可用 `IndexLogic.TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS` 访问（ES module 命名导出挂在模块命名空间上）。

- [ ] **Step 3: 改 `onTouchEnd`**

`pages/index/index.js:516-527`，替换为：

```js
  onTouchEnd(e) {
    if (this.data.saveVoicePopup && this.data.saveVoicePopup.visible) return;

    if (this.isRecordingStarted) {
      if (this.data.showCancelHint) {
        logger.logUserAction('record_cancel', { preState: AppState.Recording, postState: AppState.Idle, duration: Date.now() - this.touchStartTime })
      } else {
        logger.logUserAction('record_end', { preState: AppState.Recording, postState: AppState.Generating, duration: Date.now() - this.touchStartTime })
      }
    }
    IndexLogic.handleTouchEndOutcome(this, e)
  },
```

- [ ] **Step 4: 改 `onTouchMove`**

`pages/index/index.js:529-533`，替换为：

```js
  onTouchMove(e) {
    if (this.data.saveVoicePopup && this.data.saveVoicePopup.visible) return;

    IndexLogic.handleTouchMoveOutcome(this, e)
  },
```

- [ ] **Step 5: 改 `onTouchCancel`**

`pages/index/index.js:535-559`，替换为：

```js
  onTouchCancel(e) {
    if (this.data.saveVoicePopup && this.data.saveVoicePopup.visible) return;
    IndexLogic.handleTouchCancelOutcome(this)
  },
```

- [ ] **Step 6: 改 `onHide`**

`pages/index/index.js:405-420`，替换为：

```js
  onHide() {
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    clearSaveVoicePopupTimer(this)
    IndexLogic.handleTouchCleanupOutcome(this, 'hide')
  },
```

- [ ] **Step 7: 改 `onUnload`**

`pages/index/index.js:437-461`，替换为：

```js
  onUnload() {
    if (this._controllerWatcher) {
      clearInterval(this._controllerWatcher)
      this._controllerWatcher = null
    }
    this._stopAuthLoadingAnimation()
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    clearSaveVoicePopupTimer(this)
    IndexLogic.handleTouchCleanupOutcome(this, 'unload')
    const activeSession = this.controller?.getActiveSession?.()
    if (activeSession && activeSession.type === 'shared') {
      logger.info('Page', 'ShareSessionReleased', { storyId: activeSession.storyId })
    }
  },
```

- [ ] **Step 8: 跑全部相关测试**

Run: `npx vitest run test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts test/touch-log-coverage.test.ts test/touch-constants.test.ts`
Expected: PASS。

- [ ] **Step 9: 跑 typecheck**

Run: `npm run typecheck`（项目命令不存在则跑 `npx tsc --noEmit -p .` 或 README/AGENTS.md 中规定的命令）
Expected: 0 error。

- [ ] **Step 10: 跑 lint**

Run: `npm run lint`（项目命令）
Expected: 0 warning（允许项目的现有警告）。

- [ ] **Step 11: 提交**

```bash
git add pages/index/index.js
git commit -m "refactor(index): wire outcome static methods + remove duplicate ripple + TouchStartBlocked"
```

---

## Task 6: 最终验证 + 全量回归

**Files:** 无新增修改

- [ ] **Step 1: 全量 vitest**

Run: `npx vitest run`
Expected: 既有所有测试 + 4 组新/扩测试全过。

- [ ] **Step 2: typecheck**

Run: `npm run typecheck`
Expected: 0 error。

- [ ] **Step 3: lint**

Run: `npm run lint`
Expected: 无新增警告。

- [ ] **Step 4: 复核改动文件清单**

确认仅触动：
- `pages/index/index.logic.ts`（新增常量、5 个静态方法、catch 增强、resolve 日志）
- `pages/index/index.js`（删除重复 ripple、`LONG_PRESS_DURATION`、接入 outcome 静态方法、补 TouchStartBlocked 日志）
- `test/touch-constants.test.ts`（新建）
- `test/touch-log-coverage.test.ts`（新建）

未触动：`pages/index/index.wxml`、`pages/index/index.wxss`、`services/`、`cloudfunctions/`、其他页面。

- [ ] **Step 5: 提交（如有遗漏）**

若还有遗漏的格式/lint 修复，单独 commit：`git commit -m "chore(index): final lint pass"`。

---

## Self-Review

**Spec 覆盖检查：**

| Spec § | 要求 | 覆盖 Task |
|---|---|---|
| §4.1 TOUCH_CONSTANTS | 集中常量 | Task 1 |
| §4.2 resetTouchState | 新增静态方法 | Task 4（含在 5 个方法中） |
| §4.3 handleTouchStart 合并 ripple | index.js 删重复 | Task 2 + Task 4 |
| §4.4 日志规范表 11 条 | 每条 action 路径 | Task 4（IndexLogic）+ Task 5（TouchStartBlocked）+ Task 3（LongPress 系） |
| §4.5 catch 增强 + StartOk | 长按错误日志 | Task 3 |
| §4.6 index.js 调整 | 拦截 + 委派 | Task 5 |
| §4.7 测试矩阵 | 4 组测试 | Task 1, 3, 4 各自新建/扩展 |
| §3 现状行为契约 | 既有两组测试 100% 保留 | Task 1/2/3/5 末尾既有测试断言 |
| §6 验证策略 | vitest + typecheck + lint | Task 6 |

**占位符扫描：** 无 TBD/TODO。所有代码块完整。

**类型一致性：**
- `TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS` 在 Task 1 定义、Task 5 引用——一致。
- `IndexLogic.handleTouchStartOutcome(page, e)` 在 Task 4 定义、Task 5 引用——一致。
- `IndexLogic.handleTouchCleanupOutcome(page, 'hide' | 'unload')` 在 Task 4 定义、Task 5 引用——一致。
- `IndexLogic.resetTouchState(page)` 在 Task 4 定义、Task 4 内自用——一致。

**风险已识别：** 日志决策下沉到 IndexLogic 是对 spec §4.6 的实现方式微调，已在 Task 4 设计备注中说明原因（满足 §4.7 测试覆盖要求）。

---

## Execution Handoff

计划已写入 `docs/superpowers/plans/2026-07-02-index-touch-state-machine.md`。两种执行方式：

1. **Subagent-Driven（推荐）** — 每个 Task 派发独立 subagent，Task 间人工 review
2. **Inline Execution** — 在当前会话内按 Task 顺序批量执行

请选择执行方式。