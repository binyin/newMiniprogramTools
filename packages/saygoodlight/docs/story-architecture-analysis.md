# 故事生成线、故事切换、界面提示控制架构分析

## 核心类职责

### 1. MakeStoryController (makestory.controller.ts)
**职责**: 对外暴露的控制器，封装StorySessionManager
- 提供makeStory、start、stop、cancel、pause、resume、playStory、applyVoiceConfig等方法
- 负责设置凭证和更新回调
- 作为外部调用的入口点

### 2. StorySessionManager (session-manager.ts)
**职责**: 管理故事会话的核心类
- 预加载LLM配置、ASR、API密钥
- 处理ASR结果和文本输入
- 创建和管理StorySession实例
- 处理语音配置切换（applyVoiceConfig）
- 管理录音开始/停止/取消
- 协调各服务之间的交互

### 3. StorySession (story-session.ts)
**职责**: 单个故事会话的完整生命周期管理
- 协调StoryGenerator、AudioQueueManager、StoryPlayer
- 处理段落生成、音频准备、播放控制
- 管理会话状态（Idle、Recording、Generating、Playing、Paused、Complete、Error）
- 处理错误和清理
- 管理预加载和重试逻辑

### 4. StoryGenerator (story.generator.ts)
**职责**: 负责通过LLM生成故事文本
- 使用LLMStreamService进行流式生成
- 处理LLM配置获取
- 管理生成过程中的回调

### 5. LLMStreamService (llm.stream.ts)
**职责**: 处理与LLM API的通信
- 支持流式响应（chunked）
- 解析SSE数据并提取段落
- 处理多种LLM提供商（deepseek、siliconflow、tencent）

### 6. StoryPlayer (story-player.ts)
**职责**: 管理TTS合成和音频播放
- 处理语音配置切换（applyVoiceConfig）
- 协调TtsSynthesizer和TtsQueue
- 管理段落音频的生成和缓存

### 7. AudioQueueManager (audioQueue.service.ts)
**职责**: 模块级单例，管理音频队列和播放控制
- **全局唯一**：通过 `getAudioQueue()` 获取，bgAudioManager.on*() 绑定一次永不重绑
- `reset(callbacks?, title?)` 替代 `destroy()`：清空队列+停止播放，保留事件绑定
- `setCallbacks(callbacks)`：动态更新回调引用，解耦会话与播放器
- `firstAudioReadyFired` 标记：防止异步事件污染 isPlaying 导致首段就绪回调丢失

### 8. StoryPipelineTracker (story-pipeline-tracker.ts)
**职责**: 跟踪整个故事生成管道的性能指标
- 记录各阶段的耗时和状态
- 收集性能数据用于分析

### 9. StatusLogger (story.status.ts)
**职责**: 记录故事状态变化的日志
- 提供asr、story、tts、play状态的日志记录
- 管理会话ID

### 10. ToastHandler (toast-handler.ts)
**职责**: 处理界面提示
- showProgress: 显示进度提示
- showGenerating: 显示生成中动画
- showError: 显示错误提示
- showContent: 显示内容
- showTitle: 显示标题

## 类关系图

```
┌─────────────────────────────────────────────────────────────┐
│                    MakeStoryController                      │
│  (对外控制器，封装StorySessionManager)                      │
└───────────────────────┬─────────────────────────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────────────────────────┐
│                   StorySessionManager                      │
│  (核心管理类，协调各服务)                                   │
└─────────┬───────────────────────────────────────────────────┘
          │
          ├─── 创建/管理 ───▶ StorySession
          │                    │
          │                    ├─── 协调 ───▶ StoryGenerator
          │                    │              (生成故事文本)
          │                    │
          │                    ├─── 共享引用 ──▶ AudioQueueManager (单例)
          │                    │                (管理音频队列，通过 getAudioQueue() 获取)
          │                    │
          │                    └─── 协调 ───▶ StoryPlayer
          │                                   (管理TTS合成)
          │
          ├─── 预加载 ───▶ LLMStreamService
          │                (处理LLM API通信)
          │
          └─── 跟踪 ───▶ StoryPipelineTracker
                          (性能指标跟踪)

┌─────────────────────────────────────────────────────────────┐
│  AudioQueueManager (模块级单例)                              │
│  - getAudioQueue() 返回全局唯一实例                          │
│  - bgAudioManager.on*() 绑定一次，永不重绑                  │
│  - reset() 清空队列+停止播放，保留事件绑定                   │
│  - setCallbacks() 动态更新回调引用                           │
└─────────────────────────────────────────────────────────────┘
```

## AudioQueueManager 单例生命周期

```
应用启动
    │
    ▼
getAudioQueue() 首次调用
    │
    ├─── new AudioQueueManager()
    │
    ├─── bgAudioManager = wx.getBackgroundAudioManager()
    │
    ├─── bgAudioManager.onEnded(boundOnEnded)   ← 绑定一次
    ├─── bgAudioManager.onPlay(boundOnPlay)     ← 绑定一次
    ├─── bgAudioManager.onPause(boundOnPause)   ← 绑定一次
    ├─── bgAudioManager.onStop(boundOnStop)     ← 绑定一次
    └─── bgAudioManager.onTimeUpdate(boundOnTimeUpdate) ← 绑定一次
              │
              ▼ (后续所有 session 共享此实例)

故事切换:
    │
    ├─── 旧 session.destroy()
    │    ├─── audioManager.reset()           ← 清空队列+停止播放，保留绑定
    │    └─── audioManager.setCallbacks({})  ← 解绑旧 session 回调
    │
    └─── 新 session(config.audioQueue = getAudioQueue())
         ├─── audioManager.setCallbacks(newCbs) ← 绑定新 session 回调
         └─── 继续播放，无需重新绑定 bgAudioManager
```

**关键约束：**
- bgAudioManager 是微信全局单例，`on*()` 绑定后不可卸载（`off*()` 会移除所有监听器）
- `reset()` 替代 `destroy()`：清空队列、停止播放、重置状态，但不解绑事件
- `setCallbacks()` 替代构造注入：每次新 session 更新回调引用
- StorySession.destroy() 调用 `reset()` + `setCallbacks({})`，不销毁 bgAudioManager

**竞态防护：**
- `firstAudioReadyFired` 标记替代 `!this.isPlaying` 判断，防止旧 session 的异步 stop 事件污染新 session 的 isPlaying 状态

## 故事生成线流程

```
用户输入 (语音/文本)
    │
    ▼
MakeStoryController.makeStory()
    │
    ▼
StorySessionManager处理输入
    │
    ├─── ASR服务处理语音 ──▶ AsrService
    │
    ├─── 验证输入长度 ──▶ <7字符显示错误
    │
    └─── 创建StorySession
         │
         ▼
    StorySession.startGeneration()
         │
         ▼
    StoryGenerator.generate()
         │
         ├─── 获取LLM配置 ──▶ LLMStreamService
         │
         └─── 流式生成故事
              │
              ├─── onParagraph回调 ──▶ StorySession.handleParagraph()
              │                        │
              │                        ├─── 添加到AudioQueueManager
              │                        └─── 预加载TTS合成
              │
              └─── onComplete回调 ──▶ StorySession.handleStoryComplete()
                                       │
                                       └─── 更新缓存和历史记录
```

## 故事切换流程

```
用户录音或输入文本
    │
    ▼
StorySessionManager.onValidInputInternal()
    │
    ├─── 1. 销毁旧 session
    │    ├─── activeSession.pause(true)   ← 强制停止，清空底层缓冲
    │    ├─── activeSession.destroy()     ← audioManager.reset() + setCallbacks({})
    │    └─── activeSession = null
    │
    ├─── 2. getAudioQueue() 获取单例
    │
    ├─── 3. 创建新 StorySession
    │    ├─── config.audioQueue = getAudioQueue()  ← 传入单例引用
    │    └─── new StorySession(config)
    │
    └─── 4. 新 session 开始生成
         ├─── audioManager.setCallbacks(newCbs)    ← 绑定新 session 回调
         └─── storyGenerator.generate()

角色切换 (applyVoiceConfig):
    │
    ├─── 解析新角色配置 ──▶ resolveVoiceConfig()
    │
    ├─── 写入存储 ──▶ wx.setStorageSync('selectedRoleId')
    │
    └─── 如果有活跃会话
         │
         ▼
    StorySession.applyVoiceConfig(voice, customVoiceUri)
         │
         ▼
    StoryPlayer.applyVoiceConfig(voice, customVoiceUri)
         │
         ├─── 1. 暂停当前播放
         │
         ├─── 2. 原子切换TTS provider
         │
         ├─── 3. 记录当前播放段落索引
         │
         ├─── 4. 清除索引之后的所有pending任务
         │
         └─── 5. 用新voice重新派发段落
```

## 界面提示控制

```
ToastHandler (界面提示管理器)
    │
    ├─── showProgress(text, duration) ──▶ 显示进度提示
    │
    ├─── showGenerating() ──▶ 显示生成中动画 (故事生成中...)
    │
    ├─── showError(text, duration) ──▶ 显示错误提示
    │
    ├─── showContent(text) ──▶ 显示内容
    │
    ├─── showTitle(text) ──▶ 显示标题
    │
    └─── clear() ──▶ 清除所有提示

使用场景:
- 故事生成时: showGenerating()
- 语音识别时: showProgress("识别中...")
- 播放错误时: showError("播放出错")
- 显示故事标题: showTitle(storyTitle)
```

## 状态管理

```
MakeStoryStatus (故事状态枚举)
    │
    ├─── Idle ──▶ 空闲状态
    │
    ├─── Recording ──▶ 录音中
    │
    ├─── Generating ──▶ 生成中
    │
    ├─── Playing ──▶ 播放中
    │
    ├─── Paused ──▶ 暂停中
    │
    ├─── Complete ──▶ 完成
    │
    └─── Error ──▶ 错误

状态转换:
Idle → Recording → Generating → Playing → Complete
                  ↓
                 Error
Playing ↔ Paused
```

## 错误处理机制

1. **ASR错误**: AsrService处理，通过回调通知StorySessionManager
2. **LLM错误**: LLMStreamService处理，通过回调通知StoryGenerator
3. **TTS错误**: StoryPlayer处理，通过回调通知StorySession
4. **播放错误**: AudioQueueManager（单例）处理，通过回调通知StorySession
5. **界面提示**: ToastHandler显示用户友好的错误信息

## 关键设计模式

1. **回调模式**: 所有异步操作通过回调通知结果
2. **状态机**: MakeStoryStatus管理会话状态
3. **管道模式**: StoryPipelineTracker跟踪整个流程
4. **队列模式**: AudioQueueManager（模块级单例）管理音频播放队列
5. **热替换**: StoryPlayer支持运行时切换TTS provider
6. **单例复用**: AudioQueueManager 通过 `getAudioQueue()` 全局唯一，避免 bgAudioManager 事件泄漏

## 性能优化

1. **预加载**: LLM配置、API密钥、TTS服务
2. **并行处理**: 段落生成和TTS合成并行进行
3. **缓存管理**: CacheManager管理音频缓存
4. **错误重试**: TTS合成失败自动重试
5. **资源清理**: 会话销毁时调用 reset() 清空播放状态，bgAudioManager 事件绑定永不释放
6. **单例复用**: AudioQueueManager 全局唯一，避免反复创建/销毁导致的事件泄漏
