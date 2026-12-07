# Pipeline 真实出声时间追踪 + 异常阈值收紧

日期: 2026-06-06
状态: 设计稿（待用户审阅）
作者: opencode

## 背景

故事管道日志（`story_pipeline`）目前的 `prepareDuration` 字段含义是
`firstAudioReadyTime - releaseTime`，即"TTS 转换完成 + src 赋值到 BackgroundAudioManager"的工程就绪时机。

这与用户感知的"录音完到第一次听到声音"之间，存在 100-500ms 微信底层延迟
（src 赋值后到 `BackgroundAudioManager.onPlay` 真正触发的间隔），当前字段无法区分
"工程节奏慢"和"微信系统延迟慢"。

另外当前 `analyze_pipeline.py` 的异常阈值（首声 5s / TTS 等待 2s / LLM 30s）偏松，
按用户感知敏捷性收紧。

## 目标

1. 新增 `playLatencyDuration` 字段衡量"微信系统延迟"，帮助定位"工程 OK 但用户感知慢"
2. `analyze_pipeline.py` 异常阈值收紧到用户感知敏捷性合理区间
3. 保持 `prepareDuration` 现有语义不变（工程节奏），不破坏旧数据兼容

## 字段定义

`PipelineLog.playLatencyDuration: number` (毫秒)
- 计算：`firstAudioPlayedTime - firstAudioReadyTime`
- 微信正常 < 200ms，> 500ms 视为异常（系统/设备问题）
- 旧数据无此字段 → 0

## 数据流

```
用户松手 (releaseTime)
  ↓
ASR (asrEndTime)
  ↓
LLM 流式生成 (llmStartTime → llmEndTime)
  ↓ 首段生成
TTS 转换 (ttsTiming[0])
  ↓ TTS 完成 + src 赋值
audioManager.setAudioReady(0)
  → 触发 onFirstAudioReady 回调
  → tracker.onFirstAudioReady()
  → firstAudioReadyTime = Date.now()        // 已有
  ↓ 微信底层缓冲/解码
BackgroundAudioManager.onPlay 物理触发
  → audioQueue.boundOnPlay()
  → firstAudioPlayedTime = Date.now()       // 新增
  → 触发 onFirstAudioPlayed 回调
  → tracker.onFirstAudioPlayed(time)
  ↓
flush() 输出 story_pipeline
  → playLatencyDuration = firstAudioPlayedTime - firstAudioReadyTime
```

## 代码改动

### 1. services/audioQueue.service.ts

- 加 `private firstAudioPlayedTime: number = 0`
- `AudioQueueCallbacks` 接口加 `onFirstAudioPlayed?: (timestamp: number) => void`
- `boundOnPlay` 改为：
  ```ts
  this.boundOnPlay = () => {
    this.isPlaying = true
    if (this.currentIndex === 0 && this.firstAudioPlayedTime === 0) {
      this.firstAudioPlayedTime = Date.now()
      this.callbacks?.onFirstAudioPlayed?.(this.firstAudioPlayedTime)
    }
  }
  ```

### 2. services/story-pipeline-tracker.ts

- 加 `private firstAudioPlayedTime = 0`
- 加 `onFirstAudioPlayed(time: number)` 锚点方法：
  ```ts
  onFirstAudioPlayed(time: number): void {
    if (this.firstAudioPlayedTime > 0) return  // 去重
    this.firstAudioPlayedTime = time
    const playLatency = this.firstAudioReadyTime > 0
      ? time - this.firstAudioReadyTime
      : 0
    logger.logUserAction('story_pipeline_first_audio_played', {
      storyId: this.storyId,
      timestamp: time,
      playLatency
    })
  }
  ```
- `PipelineLog` 接口加 `playLatencyDuration: number`
- `compute()` 返回值加：
  ```ts
  playLatencyDuration: this.firstAudioPlayedTime > 0
    ? this.firstAudioPlayedTime - this.firstAudioReadyTime
    : 0
  ```

### 3. services/story-session.ts

- AudioQueueManager 回调加 `onFirstAudioPlayed: (ts) => this.pipelineTracker?.onFirstAudioPlayed(ts)`
- `services/story.types.ts` 顶层**不动**（UI 不需要这个事件，tracker 通过 audioManager 直接拿到）

## 脚本改动 (analyze_pipeline.py)

### list 视图
- 加列 `Play延迟`（位置在 `TTS等待` 之前）
- fmt_ms 输出，旧数据 = `-`
- 列宽 8

### detect_anomalies
- 新增规则：
  ```python
  play_ms = parse_num(ctx.get('playLatencyDuration'))
  if play_ms is not None and play_ms > 500:
      reasons.append(f"Play延迟高 ({fmt_ms(play_ms)})")
  ```
- 阈值收紧：
  | 字段 | 旧 | 新 |
  |---|---|---|
  | `prepareDuration` | > 5000 | > 2500 |
  | `ttsWaitMax` | > 2000 | > 1000 |
  | `llmDuration` | > 30000 | > 15000 |

## 测试

### 单元测试
`test/logger-user-action.test.ts` 新增 `onFirstAudioPlayed` 测试段：
- 类比 `onFirstAudioReady` 的现有测试
- 覆盖：首次调用记录、重复调用去重、playLatency 正确计算

### 集成验证
1. 部署到 patch_logic 或 main_dev 环境
2. 实际录一次音，跑 `python3 analyze_pipeline.py list 1`
3. 验证 list 视图中 `Play延迟` 列有数值（如 100-300ms）
4. 跑 `python3 analyze_pipeline.py anomaly 5`
5. 验证 playLatencyDuration > 500ms 告警规则不误报

## 兼容性

- 旧数据无 `playLatencyDuration` 字段 → analyze 脚本显示 `-`
- 旧数据 `success=true` 但 `prepareDuration=0` → 仍按"首声丢失"告警（46fb096 已有）
- 不删字段、不重命名 → 无破坏性

## 错误处理

- onPlay 多次触发去重：`currentIndex === 0 && firstAudioPlayedTime === 0` 保证只在首次出声时记录
- 微信 onPlay 从未触发（如底层崩溃）→ `playLatencyDuration = 0` 且 `prepareDuration > 0` → 被"首声丢失"覆盖
- audioQueue 销毁不清理 `firstAudioPlayedTime`（tracker flush 时按需读取）

## 不在本次范围

- 保留 `prepareDuration` 字段不变（用户没要求替换）
- story.types.ts 顶层回调（UI 不需要）
- `ttsWaitMax` 拆 `ttsWaitCount` / `ttsWaitTotal`（P2，留到下个 PR）
- onCanplay 兜底（BackgroundAudioManager.onPlay 在本项目环境已稳定）

## 涉及文件

| 文件 | 改动 |
|---|---|
| `services/audioQueue.service.ts` | +onFirstAudioPlayed 回调 + 字段 |
| `services/story-pipeline-tracker.ts` | +onFirstAudioPlayed 锚点 + playLatencyDuration |
| `services/story-session.ts` | 回调透传 |
| `analyze_pipeline.py` | +Play延迟 列 + 阈值收紧 + 告警规则 |
| `test/logger-user-action.test.ts` | +onFirstAudioPlayed 单元测试 |
