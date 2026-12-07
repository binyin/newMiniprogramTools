# 主页触摸状态机收敛设计

> 日期：2026-07-02
> 范围：`pages/index/index.logic.ts` + `pages/index/index.js`
> 不动：`pages/index/index.wxml`、`pages/index/index.wxss`、`services/`、`cloudfunctions/`

## 1. 背景与目标

主页 `.container` 上同时承载两套交互：320ms 内点击播放/暂停、320ms 后长按录音；移动阶段实时跟随波纹位置，并在垂直上滑 > 80px 时进入"取消区"。touchcancel / hide / unload 在录音中需要兜底释放麦克风。

代码在 `index.js`（页面方法）和 `index.logic.ts`（业务逻辑）之间分裂：
- `onTouchStart` 把同一份 `rippleX/Y` 写入做了两次（page.setData + IndexLogic.handleTouchStart）
- `handleTouchEnd` 里 400ms 短按阈值与 `LONG_PRESS_DURATION = 320` 是两套独立常量
- `handleLongPressTrigger` catch 分支只记 `{ error: e?.message }`，缺失 stack
- `handleTouchMove` 在未启动录音时清 `longPressTimer` 没有日志，导致"点了没反应"类问题难以排查
- `onTouchCancel` 路径里 stop/cancel 调用本身没有 outcome 日志

本设计在不改变对外行为的前提下：
1. 消除重复写入 / 常量重复
2. 按 `log-std.md` 规范补全触摸状态机的每条路径日志
3. 提升后续维护性，方便定位"长按录制中断"类工单

## 2. 不在范围内

- 320ms 长按阈值调整
- 80px 上滑取消阈值调整
- 波纹动画、半径、位置（wxml/wxss）
- controller.start/stop/cancel 内部时序
- share / settings / history 子页面

## 3. 现状行为契约（必须保持）

已由 `test/touch-handlers.test.ts` 与 `test/longpress-ripple-cleanup.test.ts` 锁定：

| 场景 | 期望 |
|---|---|
| 短按 (< 320ms) | 不调 controller 任何方法，`isRecordingStarted` 仍 false |
| 长按后普通松手 | 调 `controller.stop()`，不调 cancel |
| 长按后上滑到取消区松手 | 调 `controller.cancel()`，不调 stop |
| `controller.start()` reject | recordingActive / showWaveform / isRecording / isLoading 全部归零 |
| 录音中 touchcancel | 调 stop()（非取消态）/ cancel()（取消态） |
| 录音中 onUnload | 调 stop()，清 longPressTimer |

本设计必须保留 100% 的现有断言。

## 4. 设计

### 4.1 常量集中在 `index.logic.ts`

`pages/index/index.logic.ts` 新增：

```ts
export const TOUCH_CONSTANTS = {
  LONG_PRESS_DURATION_MS: 320,  // 长按触发录音阈值
  SHORT_PRESS_MAX_MS: 400,      // 短按边界，等长按阈值 + 80ms 缓冲
  CANCEL_THRESHOLD_PX: 80       // 上滑取消距离
} as const
```

`pages/index/index.js`：
- 顶部删除 `const LONG_PRESS_DURATION = 320`
- 改为 `import { TOUCH_CONSTANTS } from './index.logic'` 并使用 `TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS`
- `handleTouchEnd` 里原来硬编码的 400 一并替换为 `TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS`

### 4.2 触摸状态机状态归位

`IndexLogic` 新增一个内部 `resetTouchState(page)` 静态方法，封装：

```ts
page.isRecordingStarted = false
page.touchStartY = 0
page.touchStartX = 0
page.touchStartTime = 0
```

被以下位置复用：
- `handleTouchEnd` 末尾
- `handleLongPressTrigger` reject 分支
- `onTouchMove` 在未启动录音时清 timer 后保留状态但记录日志（**不** reset，因为用户还在手指上）

不迁移到 `index.js`：`onHide` / `onUnload` / `onTouchCancel` 已在那边实现，先保留位置，但**这两条路径也补日志**（详见 4.4）。

### 4.3 `IndexLogic.handleTouchStart`

合并来自 `index.js` 的重复 ripple 写入：

```ts
static handleTouchStart(page: any, e: any): void {
  const touch = e.touches[0]
  page.touchStartX = touch.clientX
  page.touchStartY = touch.clientY
  page.touchStartTime = Date.now()
  page.isRecordingStarted = false
  page.setData({ rippleX: touch.clientX, rippleY: touch.clientY })
}
```

`index.js` `onTouchStart` 删除重复 `if (e.touches && e.touches.length > 0) { this.setData({ rippleX, rippleY }) }` 整段。

### 4.4 日志规范

每次状态转换追加一条 `logger.info('Page', <Action>, { context })`，遵循 `log-std.md`：

| 触发 | module | action | context |
|---|---|---|---|
| onTouchStart 通过所有前置检查 | Page | `TouchStart` | `{ x, y }` |
| onTouchStart 被弹窗/未授权/controller 缺失拦截 | Page | `TouchStartBlocked` | `{ reason }`，reason ∈ `popup \| no_controller \| auth_denied \| auth_unknown` |
| touchmove（节流：每 150ms 一次 + 首帧） | Page | `TouchMove` | `{ x, y, deltaY, isRecording }` |
| touchmove 在未启动录音状态 | Page | `TouchMoveBeforeTrigger` | `{ x, y, deltaY }` |
| 已录音 + touchend（normal） | Page | `TouchEndStopRecording` | `{ duration, hadCancelHint: false }` |
| 已录音 + touchend（cancel 区） | Page | `TouchEndCancelRecording` | `{ duration, hadCancelHint: true }` |
| 未录音 + touchend (< SHORT_PRESS_MAX_MS) | Page | `TouchEndShortPress` | `{ duration, restoredHint: boolean }` |
| touchcancel 录音中 | Page | `TouchCancelOutcome` | `{ outcome: 'stop' \| 'cancel', wasRecording: true }` |
| touchcancel 未录音 | Page | `TouchCancel` | `{ wasRecording: false }` |
| onHide / onUnload 录音中清理 | Page | 保留 `RecordingCleanupOnHide` / `RecordingCleanupOnUnload` | — |
| `handleLongPressTrigger` reject | IndexLogic | `HandleLongPressTrigger_StartFailed` | `{ error: e?.message, stack: e?.stack }` |
| `handleLongPressTrigger` resolve（happy path） | IndexLogic | `HandleLongPressTrigger_StartOk` | `{}` |

节流实现：
- 在 `index.js` 顶层维护一个 `_lastTouchMoveLogAt = 0`，`onTouchMove` 入口判定 `Date.now() - last > 150` 才输出 `TouchMove` 日志；move 第一帧和 cancel hint 切换的帧无论间隔强制输出。

### 4.5 `HandleLongPressTrigger` reject 分支增强

```ts
} catch (e: any) {
  logger.error('IndexLogic', 'HandleLongPressTrigger_StartFailed', {
    error: e?.message,
    stack: e?.stack
  })
  // 后续归零逻辑不变
}
```

happy path 在 `controller.start()` resolve 后追加：

```ts
logger.info('IndexLogic', 'HandleLongPressTrigger_StartOk', {})
```

### 4.6 `index.js` 触摸方法调整

`onTouchStart`：
- 删除 `if (e.touches && e.touches.length > 0) { this.setData(...) }`
- 在最前面（弹窗/授权拦截之后）写入 `logger.info('Page', 'TouchStart', { x: e.touches[0].clientX, y: e.touches[0].clientY })`
- 拦截分支记录 `TouchStartBlocked` + `reason`

`onTouchMove`：
- 入口节流校验
- 写 `TouchMove` 或 `TouchMoveBeforeTrigger`（依据 `isRecordingStarted`）
- 完全把判定写在 `index.js`（page 级有 `isRecordingStarted` 字段），不再写 `IndexLogic.handleTouchMove`，但保留 `IndexLogic.handleTouchMove` 作为兼容性空操作让现有测试继续运行

`onTouchEnd`：
- 已在的 `logUserAction('record_end'|'record_cancel')` 保留
- 追加 `logger.info('Page', 'TouchEndStopRecording' | 'TouchEndCancelRecording' | 'TouchEndShortPress', {...})`

`onTouchCancel`：
- 调 `controller.stop()/cancel()` 之前记录 `TouchCancelOutcome`
- 未录音分支记录 `TouchCancel`（带 `wasRecording: false`）

### 4.7 测试矩阵

**保持不动**
- `test/touch-handlers.test.ts`：所有断言不变
- `test/longpress-ripple-cleanup.test.ts`：所有断言不变

**新增**
- `test/touch-log-coverage.test.ts`：
  - mock logger
  - 断言每条路径会输出对应 Action 名
  - 用例覆盖：拦截、正常、move-without-trigger、move-with-trigger、short press、stop、cancel、cancel-after-touchcancel、hide、unload
- `test/touch-constants.test.ts`：
  - 断言 `SHORT_PRESS_MAX_MS > LONG_PRESS_DURATION_MS`
  - 断言 `CANCEL_THRESHOLD_PX` 为正整数

## 5. 文件改动清单

| 文件 | 改动 |
|---|---|
| `pages/index/index.logic.ts` | 新增 `TOUCH_CONSTANTS` 导出；改 `handleTouchStart` 合并 ripple 写入；新增 `resetTouchState` 静态方法；改 `handleLongPressTrigger` catch 增强日志、resolve 后追加 `HandleLongPressTrigger_StartOk`；end / cancel 路径调用 `resetTouchState` |
| `pages/index/index.js` | 删除 `LONG_PRESS_DURATION` 常量；从 `index.logic` import `TOUCH_CONSTANTS`；删除 `onTouchStart` 内重复 ripple 写入；为 `onTouchStart / onTouchMove / onTouchEnd / onTouchCancel / onHide / onUnload` 补日志；400ms 阈值替换为 `TOUCH_CONSTANTS.SHORT_PRESS_MAX_MS` |
| `test/touch-log-coverage.test.ts` | 新建（mock logger + 覆盖每条路径） |
| `test/touch-constants.test.ts` | 新建（断言常量关系） |

预计总计 < 200 行 diff（逻辑）+ < 150 行测试。

## 6. 验证策略

1. `npx vitest run test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts` 必须 100% 通过
2. `npx vitest run test/touch-log-coverage.test.ts test/touch-constants.test.ts` 必须 100% 通过
3. 跑 `npm run typecheck`（项目视情况调整）
4. 跑已有 `npm run lint` / `npm test`（`AGENTS.md` 规定的命令）

## 7. 风险与回滚

- 风险点 1：日志大量增加可能影响实时日志带宽。已节制到节流 150ms + 按需记录，控制量级。
- 风险点 2：常量集中可能让现有 `import` 顺序变化。已确认 `index.js` 已 import 多个 `./index.logic.*` 模块，新增一个 import 不引入循环。
- 回滚：单文件 `git revert` 即可，无数据库/云函数改动。

## 8. 后续可选项（不在本期）

- 320ms → 用户配置可调
- 把"长按录音"做成云配置开关
- 把触摸状态机迁移到独立 `services/touch-state-machine.ts`（当前因只服务主页，按 YAGNI 不动）
