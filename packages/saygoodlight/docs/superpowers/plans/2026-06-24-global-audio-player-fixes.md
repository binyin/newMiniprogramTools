# 修复计划：GlobalAudioPlayer 重构代码审查后续

## 目标
修复当前 `main_dev` 分支未提交代码中 `services/global-audio-player.ts` 与 `services/story-session.ts` 的 Critical 与 Important 级问题，使其符合 KISS、高内聚、面向对象设计以及 AGENTS.md 的工业级规范。

## 全局约束（Global Constraints）
- 工业级应用：禁止硬编码，优先云配置。
- 完善的错误处理和恢复机制。
- 所有用户业务操作必须有日志记录。
- 所有错误必须有日志，且日志包含能帮助分析问题的上下文。
- TypeScript 模块化，一个文件聚焦一个功能，单个函数不超过 20 行。
- 每次完成一个任务即提交 git。
- 不得修改设计界面，本次为播放器逻辑修复。
- 本次变更不得破坏已有测试；新增/修改代码需补充对应回归测试。

## 任务列表

### Task 1: 修复 GlobalAudioPlayer 状态机竞态与边界问题
**文件**: `services/global-audio-player.ts` (主), `app.js` (顺带)
**内容**:
1. 将 `switchingSegment` 布尔标记重构为带目标 `src` / `currentIndex` 的切换令牌，避免用户真实 stop/pause 被误吞。
2. 修复 `bindListeners()`：移除旧监听器后再绑定，或加 `listenersBound` 标志保证只绑定一次，并修正注释。
3. 修复 `onAudioEnded()`：放行自然结束，但拦截已 `played` 的重复事件，对 `ready`/`pending` 等异常状态记录 warn 日志。
4. 修复 `init()`：不得修改调用方传入的 `PlaybackContext` 对象；将 `enabled` 默认值前移到 `StorySession.buildPlaybackContext()` 或复制默认值。
5. 移除 `app.js` 中无意义的 `_globalAudioPlayerInstance` 引用（若仅用于触发构造，保留 `GlobalAudioPlayer.getInstance()` 一行即可）。

### Task 2: 恢复关键日志锚点与上下文
**文件**: `services/global-audio-player.ts`, `services/story-session.ts`
**内容**:
1. 恢复 `AudioEnded`、`BgAudio_Stopped`、`PlayCurrent_*`、`SetAudioReady` 等关键日志锚点。
2. 所有日志必须携带 `storyId`、`currentIndex`、`queueLength` 等上下文字段。
3. 在 `StorySession` 的关键业务操作（生成、TTS、播放状态转换、错误）处补充/保留上下文日志。

### Task 3: 移除硬编码封面与标题，迁移到云配置
**文件**: `services/global-audio-player.ts`, `services/story-session.ts`, 云配置读取逻辑
**内容**:
1. 将 `COVER_URL` 硬编码从 `global-audio-player.ts` 移除。
2. 将段落标题模板 `(第X节)` 写死逻辑移除。
3. 从云配置（`getConfig`）读取 `story_cover_url` 与标题模板；若云配置不存在，提供可覆盖的默认配置项，而非代码内直接写死 URL。
4. 同步处理 `story-session.ts:saveToHistory()` 中的硬编码 `cover` URL。

### Task 4: 拆分超长函数并改善错误传播
**文件**: `services/global-audio-player.ts`
**内容**:
1. 将 `onAudioEnded()`（约 28 行）、`startPlayback()`（约 29 行）拆分为不超过 20 行的私有方法。
2. 在 `AudioQueueCallbacks` 中增加 `onError` 回调；`GlobalAudioPlayer.onError` 调用它，并由 `StorySession` 进入错误状态或尝试重播/跳过当前段落。
3. 减少 `any` 类型使用，为 `BackgroundAudioManager` / `InnerAudioContext` 声明最小接口。

### Task 5: 清理 StorySession 职责边界
**文件**: `services/story-session.ts`
**内容**:
1. 将 `saveToHistory()` 与 `consumeQuotaAsync()` 移出 `StorySession`，抽取为独立 service 或由上层注入回调。
2. 拆分构造函数、`handleParagraph()`、`preloadNextParagraph()` 使其不超过 20 行。
3. 抽取 `dispatchPreload(index)` 统一处理 `handleParagraph` 与 `preloadNextParagraph` 的重复代码。
4. 修复 `updateSpeed()`：实现倍速播放或重命名并移除公共 API。
5. 修复 `consumeQuotaAsync()` 对消费结果的处理（记录日志或触发回调）。

### Task 6: 测试补充与回归验证
**文件**: `test/global-audio-player.test.ts`, `test/story-session.test.ts` 等
**内容**:
1. 为 `switchingSegment` 新状态机补充单元测试，验证用户手动 stop/pause 不被误吞。
2. 为 `bindListeners` 补充监听器不叠加的测试。
3. 为 `onParagraphAudioReady` 回调只触发一次、GlobalAudioPlayer 状态不 regression 补充测试。
4. 运行全量测试套件，确保 0 失败。
