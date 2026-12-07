# 文字提示词入口 + 分享携带故事

日期: 2026-06-06
状态: 设计稿（待用户审阅）
作者: opencode

## 背景

当前 `MakeStoryController.start()` / `StorySessionManager.startRecording()` 强绑定录音路径
（开始 ASR 采集 → VAD 静默检测 → 文本长度 ≥ 7 触发 `onValidInput` → LLM/TTS 播放）。

需求三个补充入口能力：

1. **文字提示词入口**：业务方可以跳过录音直接传提示词触发故事生成（未来从键盘输入、推荐语、DeepLink 等入口都需要）
2. **持久化最后一次提示词**：用作分享卡片的副标题素材
3. **分享携带故事**：用户分享后，接收方打开自动按同一提示词生成同样故事（"一键听同样的故事"）

## 目标

1. 在 `MakeStoryController` / `StorySessionManager` 新增 `makeStory(prompt: string)` 方法，**绕过 ASR**，直接走 LLM/TTS 播放
2. 持久化最后一次有效提示词到 Storage
3. `onShareAppMessage` 把截断后的提示词塞到 `query.prompt`；`onLoad(options)` 解析后调 `makeStory`
4. 复用现有 UI 状态机（"让我想想..."→ 字幕），不修改 wxml

## 非目标

- 不新增键盘输入 UI（patch_logic 分支界面固定）
- 不修改 `prepareDuration` / 任何既有 pipeline 字段
- 不重写 onValidInput 已有逻辑（提取为私有方法复用）

## 核心设计：提取 `startSessionFromPrompt`

把 `handleAsrResult` 中"text ≥ 7 → 创建 StorySession"的核心动作抽成 `startSessionFromPrompt(text, source)`，
**仅做"销毁旧 session + 创建新 session + 写缓存"**，pipelineTracker 的生命周期仍由各入口自己管理。

```ts
private startSessionFromPrompt(text: string, source: 'asr' | 'text'): void {
  this.saveLastPrompt(text, source)
  this.onValidInputInternal(text)  // 现有创建/销毁 session 的逻辑
}
```

`onValidInputInternal` 是把现有 `onValidInput` 拆出去的私有方法，**逻辑零改动**，仅 rename + 私有化。

**为什么 pipelineTracker 不在这里管理**：
- 录音流程：tracker 在 `startRecording` 中已创建，`handleAsrResult` 调用时继续维护 `onAsrResult` / `onLlmStart`
- 文字流程：tracker 在 `makeStory` 中现场创建
- 两种入口的 tracker 锚点时机不同，混在一起会破坏现有 ASR 计时

**`handleAsrResult` 行为变化**：
```ts
// 旧
this.onValidInput(text)
// 新
this.startSessionFromPrompt(text, 'asr')
```

`onAsrResult` / `onLlmStart` 调用顺序保持不变。

## API 改动

### `MakeStoryController.makeStory`

```ts
async makeStory(prompt: string): Promise<void> {
  await this.manager.makeStory(prompt, this._openid, this._token)
}
```

### `StorySessionManager.makeStory`

```ts
async makeStory(prompt: string, openid?: string, token?: string): Promise<void> {
  // 1. 状态校验：长度 >= 7 / 非 Recording
  // 2. lazy preload（与 startRecording 一致）
  // 3. quota 校验（与 startRecording 一致：异步、不阻塞 UI）
  // 4. 创建 pipelineTracker
  //    pipelineTracker = new StoryPipelineTracker(storyId)
  //    pipelineTracker.onTextInput(prompt)
  //    pipelineTracker.onLlmStart()
  // 5. startSessionFromPrompt(prompt, 'text')
}
```

### 新增 pipeline 锚点

```ts
// services/story-pipeline-tracker.ts
onTextInput(text: string): void {
  this.asrEndTime = Date.now()       // 复用 asrEndTime 字段（不再独立）
  this.asrText = text
  logger.logUserAction('story_pipeline_text_input', {
    storyId: this.storyId, textLength: text.length, timestamp: this.asrEndTime
  })
}
```

> 决策记录：文字入口复用 `asrText` / `asrEndTime` 字段，不新增 `textInputTime` 字段
> （语义"用户输入到达"等价于 ASR 完成），保证 `analyze_pipeline.py` 兼容。

## 提示词缓存

| 项 | 值 |
|---|---|
| Storage key | `lastPrompt` |
| 写入时机 | `startSessionFromPrompt`（录音和文字入口统一） |
| 读取 API | `StorySessionManager.getLastPrompt(): string \| null` |
| 持久化 | 是（冷启动可读，分享卡片用） |
| 截断 | 仅在 `onShareAppMessage` 出口截断到 40 字（截断在前端分享层做，不污染缓存本身） |

```ts
// session-manager.ts
private static readonly LAST_PROMPT_KEY = 'lastPrompt'

private saveLastPrompt(text: string, source: 'asr' | 'text'): void {
  try {
    (wx as any).setStorageSync(StorySessionManager.LAST_PROMPT_KEY, text)
    logger.logUserAction('last_prompt_save', { source, length: text.length })
  } catch (e) {
    logger.warn('SessionManager', 'LastPromptSave failed', e, { source })
  }
}

getLastPrompt(): string | null {
  try {
    return (wx as any).getStorageSync(StorySessionManager.LAST_PROMPT_KEY) || null
  } catch (e) {
    logger.warn('SessionManager', 'LastPromptLoad failed', e)
    return null
  }
}
```

## 分享携带提示词

### 分享方（`onShareAppMessage`）

```js
onShareAppMessage() {
  const lastPrompt = wx.getStorageSync('lastPrompt') || ''
  let query = ''
  if (lastPrompt) {
    const truncated = lastPrompt.length > 40
      ? lastPrompt.substring(0, 40) + '…'
      : lastPrompt
    query = `prompt=${encodeURIComponent(truncated)}`
  }
  return {
    title: 'Panda睡前故事',
    path: '/pages/index/index' + (query ? '?' + query : ''),
    imageUrl: '/images/icon.jpg'
  }
}
```

### 接收方（`onLoad` + controller watcher）

```js
onLoad(options) {
  // ... 现有逻辑 ...
  if (options && options.prompt) {
    this._pendingSharedPrompt = decodeURIComponent(options.prompt)
    logger.logUserAction('shared_prompt_received', {
      length: this._pendingSharedPrompt.length
    })
  }
}

// 在 _bindCallbacks() 末尾 / watcher 内 controller 就绪后：
if (this._pendingSharedPrompt) {
  const p = this._pendingSharedPrompt
  this._pendingSharedPrompt = ''
  logger.logUserAction('shared_prompt_consumed', { length: p.length })
  this.controller.makeStory(p)
}
```

> 决策记录：watcher 是 setInterval 50ms 轮询，**只在 controller 首次就绪时调一次**
> （参考现有 `_bindCallbacks` 调用点），不重复触发。`_pendingSharedPrompt` 在 consume 后立即清空。

## 错误处理

| 场景 | 行为 | 提示 |
|---|---|---|
| prompt < 7 字符 | 拒绝 | `Messages.asr.tooShort`（复用） |
| 当前状态 = Recording | 拒绝 | `Messages.system.notReady` |
| 当前状态 = Generating/Playing/Paused | 走 `onValidInput` 的"打断"路径 | 无额外提示，pipelineTracker 记录 `abandoned: replaced` |
| Quota 不足 | 录音流程一致：弹 `Messages.entitlement.quotaExhausted` | （与录音一致） |
| Preload 未完成 | lazy preload（与录音一致） | 弹窗由 quota 流程决定 |
| 接收方 controller 未就绪 | 缓存 `_pendingSharedPrompt` | watcher 就绪后调 |
| 接收方 options 重复（onShow） | consume 后清空 | 不会重复 |

## 数据流

```
[录音入口]
  长按 → startRecording()
    → 创建 pipelineTracker，onRecordStart
    → asrService.startRecording
  松手 → asrService 返回 text
  → handleAsrResult(text, true)
    → onAsrResult + onLlmStart（pipeline 计时）
    → startSessionFromPrompt(text, 'asr')     ← 新
      → saveLastPrompt('asr')                  ← 新
      → onValidInputInternal(text)             ← 改名自 onValidInput
        → destroy 旧 session
        → new StorySession({...prompt: text, pipelineTracker: 现有的})
        → activeSession.startGeneration(text)

[文字入口]
  makeStory(prompt)
  → 校验 + lazy preload + quota
  → 创建新 pipelineTracker
    → onTextInput(prompt) + onLlmStart         ← 新
  → startSessionFromPrompt(prompt, 'text')     ← 新
    → saveLastPrompt('text')                   ← 新
    → onValidInputInternal(prompt)
      → new StorySession({...prompt, pipelineTracker: 新建的})
      → activeSession.startGeneration(prompt)

[分享出口]
  onShareAppMessage
  → getStorageSync('lastPrompt') → 截断 40 → query
  → 微信转发

[分享接收]
  onLoad(options.prompt)
  → decodeURIComponent → _pendingSharedPrompt
  → watcher 触发 → makeStory(_pendingSharedPrompt)
  → 走"文字入口"
```

## 兼容性

- 旧 `onValidInput` 行为完全保留（`onValidInputInternal` 是改名+私有化，外部无引用）
- `onAsrFinalResult` 回调：文字入口**不触发**（避免与录音混淆）；`onTextUpdate` 同理
- `lastPrompt` Storage key 是新键，不与现有 storage 冲突
- `analyze_pipeline.py` 字段无需改动（`asrText` / `asrDuration` 字段在文字入口下数值 = prompt 长度 / 0 ms，符合"用户输入到达"语义）

## 涉及文件

| 文件 | 改动 |
|---|---|
| `services/session-manager.ts` | +makeStory +saveLastPrompt/getLastPrompt +startSessionFromPrompt 提取 +onValidInput rename +logger |
| `services/makestory.controller.ts` | +makeStory 公开方法 |
| `services/story-pipeline-tracker.ts` | +onTextInput 锚点方法 +logger |
| `pages/index/index.js` | onShareAppMessage 加 query；onLoad 解析 + _pendingSharedPrompt；_bindCallbacks / watcher 内消费 |
| `test/session-manager.test.ts` | 新增 makeStory 单元测试 |
| `test/index-page.test.ts`（如存在）| 新增 onShareAppMessage / onLoad 解析测试 |

## 不在本次范围

- 不在 UI 加文字输入框（patch_logic 分支界面固定）
- 不动 quota 云函数（quota 校验复用现有 `runQuotaCheck`）
- 不做 ASR 文本与文字入口的合并（文字入口单独走一条入口，stat 日志区分 source）
- 不修改 `onShareTimeline`（朋友圈分享不支持 query 接收，需求 3 仅覆盖"分享给朋友"）

## 日志规范

| Tag.Action | 触发 | 关键字段 |
|---|---|---|
| `SessionManager.MakeStoryStart` | makeStory 入口 | source, promptLength, status, hasEntitlement |
| `SessionManager.MakeStoryBlockedByStatus` | 状态拒绝 | status, source |
| `SessionManager.MakeStoryInvalid` | 长度 < 7 | textLength, source |
| `SessionManager.LastPromptSave` | 写入 storage | source, length |
| `SessionManager.LastPromptLoad` | 读取 | length, hasValue |
| `StoryPipeline.TextInput` | onTextInput | storyId, textLength, textDuration: 0 |
| `UserAction.shared_prompt_received` | 接收方 onLoad | length, preview |
| `UserAction.shared_prompt_consumed` | 接收方调用 makeStory | length |
| `UserAction.last_prompt_save` | saveLastPrompt | source, length |
