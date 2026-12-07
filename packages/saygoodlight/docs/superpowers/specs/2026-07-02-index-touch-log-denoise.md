# 主页触摸日志降噪整改方案

## 背景

f8402ef 修复 `IndexLogic.TOUCH_CONSTANTS` undefined 后，长按录音可正常触发。用户在模拟器日志中看到大量无业务价值噪声：

- `[Page] [TouchStart]` —— 每次触摸都打（多手指滚动页面都会触发）
- `[Page] [TouchMove]` —— 录音时每帧 1-2 条（60fps 下每秒 60+ 条）
- `[Page] [TouchMoveBeforeTrigger]` —— 长按判定前每帧 1 条（同样噪音）
- `[Page] [TouchEndShortPress]` —— 用户短按无业务
- `getTingAudioState fail` —— 微信原生 API 报错，**项目代码无调用方**（已 grep 全仓确认）无法在用户代码层抑制

## 目标

只保留与"长按开始录音 → 释放录音"业务闭环直接相关的日志，删除噪音日志。`getTingAudioState fail` 单独走 WAServiceMainContext 问题（用户侧决策已走"帮查调用方"路径，结果已交付）。

## 范围

只改：
- `pages/index/index.logic.ts`
- `pages/index/index.js`
- `test/touch-log-coverage.test.ts`

不动：wxml/wxss、其他子页面、云函数、touch-handlers/longpress-ripple-cleanup/touch-constants 三个测试文件、spec 接口契约。

## 保留日志清单

| 模块 | 动作 | 业务语义 |
|---|---|---|
| `IndexLogic` | `HandleLongPressTrigger` | 长按开始录音（业务触发） |
| `IndexLogic` | `HandleTouchEnd_StopRecording` | 释放停止录音（业务完成） |
| `IndexLogic` | `HandleTouchEnd_CancelRecording` | 上滑取消录音（用户主动取消，业务有效） |
| `Page` | `TouchCancelOutcome` | 录音中系统取消路径（业务终止） |
| `Page` | `RecordingCleanupOnHide` | 后台切换清理（业务终止） |
| `Page` | `RecordingCleanupOnUnload` | 卸载清理（业务终止） |

## 降级日志清单（debug 级别，不入队不上传）

| 位置 | 原 info 日志 | 降为 debug 后行为 |
|---|---|---|
| `index.js:445` | `Page.TouchStartBlocked` (popup) | console.debug，不入队 |
| `index.js:450` | `Page.TouchStartBlocked` (no_controller) | console.debug，不入队 |
| `index.js:464` | `Page.TouchStartBlocked` (recording/playing) | console.debug，不入队 |

理由：拦截是调试辅助信息，正式业务以录音起/停为本，且与被删 Page 层日志同档。

## 删除日志清单

| 位置 | 日志 | 删除原因 |
|---|---|---|
| `index.logic.ts:534` | `Page.TouchStart` | 每次触摸都打，重复状态写入 |
| `index.logic.ts:560` | `Page.TouchMove` | 每帧 1-2 条，无业务 |
| `index.logic.ts:562` | `Page.TouchMoveBeforeTrigger` | 每帧 1 条，无业务 |
| `index.logic.ts:572` | `Page.TouchEndCancelRecording` | 与 `IndexLogic.HandleTouchEnd_CancelRecording` 重复 |
| `index.logic.ts:579` | `Page.TouchEndStopRecording` | 与 `IndexLogic.HandleTouchEnd_StopRecording` 重复 |
| `index.logic.ts:589` | `Page.TouchEndShortPress` | 短按非业务 |
| `index.logic.ts:603` | `Page.TouchCancelOutcome` | **保留**（业务终止路径） |
| `index.logic.ts:610` | `Page.TouchCancel` | **保留**（业务终止路径，未录音状态下的系统取消） |
| `index.logic.ts:618/621` | `RecordingCleanupOn{Hide,Unload}` | **保留** |

`handleTouchMoveOutcome` 中节流逻辑（5 行 L553-558 + `_lastTouchMoveLogAt`）一并删除；mockPage 中 `_lastTouchMoveLogAt: 0` 也清理。

## 测试重写

`test/touch-log-coverage.test.ts` 从 15 用例减为 11 用例，对齐新业务边界：

**删除用例**：
- `handleTouchStartOutcome › 输出 TouchStart + 写 ripple 与 touchStart*` → 改成验证"不输出 TouchStart，但 ripple/touchStart* 状态正确"
- 5 个 `handleTouchMoveOutcome` 用例（TouchMoveBeforeTrigger/TouchMove/3 个 throttle）→ 整个 describe 块删除

**修改用例**：
- `handleTouchEndOutcome › 短按 → 输出 TouchEndShortPress` → 改为"短按不输出日志"

**保留用例**（不变）：
- `handleTouchEndOutcome › 已录音 + 普通松手 → 输出 TouchEndStopRecording` ✓
- `handleTouchEndOutcome › 已录音 + 取消区松手 → 输出 TouchEndCancelRecording` ✓
- `handleTouchCancelOutcome` 3 用例 ✓
- `handleTouchCleanupOutcome` 3 用例 ✓

## 提交

单个 commit，message：`chore(log): strip noise touch logs and demote block hints to debug`

## 验证

- `npx vitest run test/touch-handlers.test.ts test/longpress-ripple-cleanup.test.ts test/touch-log-coverage.test.ts test/touch-constants.test.ts` 通过
- 11+11+6+4 = 32 用例（11=短按+Stop+Cancel+CancelOutcome×3+Cleanup×3 加把短按改写算入：减 7 加 1 = 32 净）
