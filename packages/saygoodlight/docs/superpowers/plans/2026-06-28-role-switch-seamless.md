# 角色切换无缝播放实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现角色切换时无缝播放，不暂停、不清空播放队列，原子切换 TtsQueue

**Architecture:** 创建新 TtsQueue 实例替换旧实例，实现完全隔离，旧队列异步销毁

**Tech Stack:** TypeScript, 微信小程序

## Global Constraints

- 单个函数不超过40行
- 所有用户业务操作必须有日志记录
- 所有错误必须有日志，且日志包含错误的上下文
- 每次完成即提交git

---

## Task 1: 修改 StoryPlayer.applyVoiceConfig 方法

**Files:**
- Modify: `services/story-player.ts:164-191`

**Interfaces:**
- Consumes: `TtsQueue`, `AudioQueueLike`, `TtsSynthesizer`
- Produces: 修改后的 `applyVoiceConfig` 方法

- [ ] **Step 1: 阅读当前代码**

```bash
cat services/story-player.ts | head -250
```

确认当前 `applyVoiceConfig` 方法的实现位置。

- [ ] **Step 2: 修改 applyVoiceConfig 方法**

将 `services/story-player.ts:164-191` 替换为：

```typescript
  applyVoiceConfig(voice: string, customVoiceUri?: string): void {
    if (this.destroyed) {
      logger.info('StoryPlayer', 'ApplyVoiceConfig_Ignored_Destroyed', { voice, customVoiceUri })
      return
    }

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

- [ ] **Step 3: 运行类型检查**

```bash
npx tsc --noEmit
```

确认没有类型错误。

- [ ] **Step 4: 提交代码**

```bash
git add services/story-player.ts
git commit -m "feat: 实现角色切换无缝播放，原子切换TtsQueue

- 创建新TtsQueue实例替换旧实例，实现完全隔离
- 旧队列异步销毁，避免回调乱飞
- 切换角色时不暂停，继续播放当前段落
- 从n+1开始用新声音重新合成TTS
- 实现无缝播放体验"
```

## Task 2: 添加详细日志

**Files:**
- Modify: `services/story-player.ts:164-191`

**Interfaces:**
- Consumes: `logger`
- Produces: 更详细的日志输出

- [ ] **Step 1: 添加 TtsQueue 创建日志**

在 Step 2 的代码中，在 `// 3. 创建新 TtsQueue` 后添加日志：

```typescript
    logger.info('StoryPlayer', 'ApplyVoiceConfig_CreateNewQueue', {
      storyId: this.storyId, currentPlayIndex, 
      oldQueueItems: this.ttsQueue.getStatus(),
      paragraphsToEnqueue: this.paragraphs.length - currentPlayIndex - 1
    })
```

- [ ] **Step 2: 添加 TtsQueue 销毁日志**

在 `// 6. 异步销毁旧 TtsQueue` 后添加日志：

```typescript
    logger.info('StoryPlayer', 'ApplyVoiceConfig_DestroyOldQueue', {
      storyId: this.storyId, oldQueueStatus: oldTtsQueue.getStatus()
    })
```

- [ ] **Step 3: 运行类型检查**

```bash
npx tsc --noEmit
```

- [ ] **Step 4: 提交代码**

```bash
git add services/story-player.ts
git commit -m "feat: 添加角色切换时TtsQueue创建/销毁的详细日志"
```

## Task 3: 测试验证

**Files:**
- Test: 手动测试场景

**Interfaces:**
- Consumes: 微信开发者工具
- Produces: 测试结果

- [ ] **Step 1: 测试暂停中切换角色**

1. 播放故事，暂停
2. 打开设置页面，切换角色
3. 点击播放按钮
4. 预期：故事从暂停位置继续播放，使用新声音

- [ ] **Step 2: 测试播放中切换角色**

1. 播放故事
2. 打开设置页面，切换角色
3. 预期：
   - 当前段落继续播放（旧声音）
   - 下一段落用新声音生成
   - 播放完当前段落后，自动播放下一段（新声音）

- [ ] **Step 3: 测试快速连续切换角色**

1. 播放故事
2. 快速切换多个角色
3. 预期：只有最后一次切换生效，之前创建的 TtsQueue 被正确销毁

- [ ] **Step 4: 检查日志**

查看控制台日志，确认：
- `ApplyVoiceConfig_CreateNewQueue` 日志输出正确
- `ApplyVoiceConfig_DestroyOldQueue` 日志输出正确
- `ApplyVoiceConfig` 日志输出正确

- [ ] **Step 5: 提交测试结果**

```bash
git add -A
git commit -m "test: 验证角色切换无缝播放功能"
```

---

## 完成标准

- [ ] 角色切换时不暂停，继续播放当前段落
- [ ] 从 n+1 开始用新声音重新合成 TTS
- [ ] 旧 TtsQueue 被正确销毁，无内存泄漏
- [ ] 无缝播放体验良好
- [ ] 日志输出完整，便于调试

---

**实现计划创建时间：** 2026-06-28
**状态：** 待执行
