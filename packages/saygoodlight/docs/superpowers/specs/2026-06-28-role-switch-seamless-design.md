# 角色切换无缝播放设计

## 问题描述

当前切换角色时存在两个问题：
1. **暂停问题**：新测试中，暂停中在设置页面切换角色，点击播放没有反应
2. **中断问题**：old测试中，在播放中切换角色，也会让播放暂停，再点击播放没有反应，多点2次才开始播放

## 根本原因

从日志分析发现：
```
13:32:35 StorySession.pause() - 用户暂停
13:32:49 role_change - 切换角色
13:32:50 AudioQueueManager.pause() - pausedWhilePlaying:false
13:32:50 TtsQueue.ClearFrom() - 清空TTS队列
13:32:57 StorySession.resume() - 状态: paused, muted:true
```

在 `AudioQueueManager.resume()` 方法中，当 `pausedWhilePlaying` 为 `false` 时，只设置了 `enabled=true`，但没有调用 `playCurrent()` 重新开始播放。

## 设计目标

1. **不暂停**：切换角色时不应该暂停当前播放
2. **不清空播放队列**：AudioQueue 保持不变
3. **原子切换 TTS**：从下个段落 n+1 开始删除 TTS 队列，用新声音重新合成
4. **无缝播放**：当前段落播放完后，自动播放下一段（等待新 TTS 生成完成）

## 方案对比

### 方案1：最小改动方案（已否决）

**核心思路：** 直接修改 `StoryPlayer.applyVoiceConfig`，移除暂停逻辑，只清空 n+1 之后的 TTS 队列。

**问题：** 不能避免 TTS 下载中回调乱飞。

### 方案2：异步销毁 TTS 方案（已否决）

**核心思路：** 取消正在转换的 TTS，异步销毁前一个 TTS 对象，新生成一个 TTS 对象。

**问题：** 改动较大，需要重构 TtsQueue。

### 方案3：原子切换 TtsQueue 方案（采用）

**核心思路：** 创建新的 TtsQueue 实例，销毁旧实例，实现完全隔离。

**优点：**
- 状态完全隔离，无竞态问题
- TTS 生命周期管理简单
- 无缝播放体验好

## 详细设计

### 流程图

```
用户切换角色
    ↓
StoryPlayer.applyVoiceConfig(voice, customVoiceUri)
    ↓
1. 原子切换 TTS provider (Synthesizer.setProvider)
    ↓
2. 获取当前播放索引 i
    ↓
3. 创建新 TtsQueue (newTtsQueue)
    ↓
4. 绑定新回调到新 TtsQueue
    ↓
5. 从 i+1 开始向新队列派发 TTS 任务
    ↓
6. 异步销毁旧 TtsQueue (旧的 converting 任务会自动忽略回调)
    ↓
7. 替换 this.ttsQueue = newTtsQueue
    ↓
8. 继续播放 (不暂停)
```

### 核心代码改造

**StoryPlayer.applyVoiceConfig：**

```typescript
applyVoiceConfig(voice: string, customVoiceUri?: string): void {
  if (this.destroyed) return

  const oldVoice = this.currentVoice
  const oldUri = this.currentCustomVoiceUri
  
  // 1. 原子切换 provider
  const factory = this.createProvider ?? createTTSProvider
  const newProvider = factory(
    { provider: this.inferProvider(customVoiceUri), voice, customVoiceUri },
    { getApiKey: this.getApiKey }
  )
  this.synthesizer.setProvider(newProvider)
  this.currentVoice = voice
  this.currentCustomVoiceUri = customVoiceUri

  // 2. 获取当前播放索引
  const currentPlayIndex = this.audioQueue.getCurrentIndex()

  // 3. 创建新 TtsQueue
  const newTtsQueue = new TtsQueue(this.synthesizer, {}, 3)
  
  // 4. 绑定新回调
  newTtsQueue.bindCallbacks({
    onAudioReady: (i, buf) => this.handleAudioReady(i, buf),
    onError: (i, err) => this.handleAudioError(i, err)
  })

  // 5. 从 i+1 开始向新队列派发 TTS 任务
  const voiceUri = customVoiceUri || voice
  for (let i = currentPlayIndex + 1; i < this.paragraphs.length; i++) {
    const text = this.paragraphs[i]
    if (text) newTtsQueue.enqueue(i, text, voiceUri, this.storyId)
  }

  // 6. 异步销毁旧 TtsQueue (不阻塞)
  const oldTtsQueue = this.ttsQueue
  setTimeout(() => oldTtsQueue.destroy(), 100)

  // 7. 替换引用
  this.ttsQueue = newTtsQueue

  // 8. 不暂停，继续播放
  logger.info('StoryPlayer', 'ApplyVoiceConfig', {
    storyId: this.storyId, oldVoice, oldUri, newVoice: voice, newUri: customVoiceUri,
    fromIndex: currentPlayIndex, totalParagraphs: this.paragraphs.length
  })
}
```

### 旧 TtsQueue 的处理

旧 TtsQueue 被销毁时：
- `items.clear()` 清空任务
- `runningCount = 0`
- 正在进行的 `runOne` 完成时检查 `!this.items.has(taskIndex)` 会忽略回调
- 旧回调不会触发新队列的任何操作

### 状态隔离

```
旧 TtsQueue (销毁中)          新 TtsQueue (运行中)
┌─────────────────┐          ┌─────────────────┐
│ items: {}       │          │ items: {         │
│ running: 0      │          │   1: converting  │
│ callbacks: null │          │   2: pending     │
└─────────────────┘          │   3: pending     │
                             │ }                │
                             │ callbacks: 绑定   │
                             │   到 player       │
                             └─────────────────┘
```

### 无缝播放保障

1. **当前段落**：已完成的音频继续播放
2. **下一段落**：新 TtsQueue 异步生成，完成后自动触发 `onAudioReady`
3. **播放队列**：AudioQueue 不受影响，播放完当前段落后等待下一段音频就绪

## 影响范围

### 需要修改的文件

1. `services/story-player.ts` - 核心逻辑改造

### 不需要修改的文件

1. `services/audioQueue.service.ts` - 播放队列保持不变
2. `services/tts/queue.ts` - TtsQueue 接口保持不变
3. `services/story-session.ts` - 透调逻辑保持不变

## 测试场景

### 场景1：暂停中切换角色

1. 播放故事，暂停
2. 打开设置页面，切换角色
3. 点击播放按钮
4. 预期：故事从暂停位置继续播放，使用新声音

### 场景2：播放中切换角色

1. 播放故事
2. 打开设置页面，切换角色
3. 预期：
   - 当前段落继续播放（旧声音）
   - 下一段落用新声音生成
   - 播放完当前段落后，自动播放下一段（新声音）

### 场景3：快速连续切换角色

1. 播放故事
2. 快速切换多个角色
3. 预期：只有最后一次切换生效，之前创建的 TtsQueue 被正确销毁

## 风险评估

### 低风险

- TtsQueue 生命周期管理简单，销毁时自动忽略回调
- AudioQueue 不受影响，播放逻辑不变

### 中风险

- 需要确保旧 TtsQueue 的 `runOne` 完成时不会触发新队列的回调
- 需要确保 `setTimeout` 销毁旧队列不会导致内存泄漏

### 缓解措施

1. 旧 TtsQueue 销毁时清空 `items`，`runOne` 完成时检查 `!this.items.has(taskIndex)` 会忽略回调
2. 使用 `setTimeout` 延迟销毁，确保正在进行的异步操作完成
3. 新 TtsQueue 完全独立，不依赖旧队列的任何状态

## 实现计划

### Phase 1：核心逻辑改造

1. 修改 `StoryPlayer.applyVoiceConfig` 方法
2. 创建新 TtsQueue 实例
3. 绑定新回调
4. 派发 TTS 任务
5. 异步销毁旧 TtsQueue

### Phase 2：测试验证

1. 测试暂停中切换角色
2. 测试播放中切换角色
3. 测试快速连续切换角色

### Phase 3：日志完善

1. 添加切换角色的日志
2. 添加 TtsQueue 创建/销毁的日志
3. 添加无缝播放的日志

---

**设计完成时间：** 2026-06-28
**设计者：** opencode
**状态：** 待实现
