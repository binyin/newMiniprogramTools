# Pipeline Play Latency 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增 `playLatencyDuration` 字段衡量"工程就绪到微信物理出声"延迟，定位"工程 OK 但用户感知慢"问题；同步收紧 `analyze_pipeline.py` 异常阈值。

**Architecture:**
- `audioQueue.boundOnPlay` 在 `currentIndex===0 && firstAudioPlayedTime===0` 时记录物理出声时间戳，触发 `onFirstAudioPlayed` 回调
- `story-pipeline-tracker` 加 `onFirstAudioPlayed(time)` 锚点方法，flush 时计算 `playLatencyDuration = firstAudioPlayedTime - firstAudioReadyTime`
- `story-session` 透传回调给 tracker
- `analyze_pipeline.py` 加 Play延迟列 + 收紧阈值 + Play延迟>500ms 告警

**Tech Stack:** TypeScript (微信小程序) + Vitest + Python 3

**Spec:** `docs/superpowers/specs/2026-06-06-pipeline-play-latency-design.md` (commit 3fd4db4)

**前置 commit:** 46fb096 (analyze 列名修正 + 首声丢失检测)

---

## File Structure

| 文件 | 改动 | Task |
|---|---|---|
| `services/story-pipeline-tracker.ts` | +`firstAudioPlayedTime` 字段、+`onFirstAudioPlayed` 锚点、+`playLatencyDuration` 字段输出 | Task 1 |
| `test/logger-user-action.test.ts` | +onFirstAudioPlayed 单元测试 (4 个用例) | Task 1 |
| `services/audioQueue.service.ts` | +`firstAudioPlayedTime` 字段、+`onFirstAudioPlayed` 回调接口、+`boundOnPlay` 判断 | Task 2 |
| `test/audioQueue.test.ts` | +onPlay 触发首声回调测试 (2 个用例) | Task 2 |
| `services/story-session.ts` | +audioManager 回调 `onFirstAudioPlayed` 透传 1 行 | Task 3 |
| `analyze_pipeline.py` | +Play延迟 列、阈值收紧、+Play延迟>500ms 告警 | Task 4 |

---

## Task 1: StoryPipelineTracker 加 playLatencyDuration（test first）

**Files:**
- Modify: `services/story-pipeline-tracker.ts:9-27` (PipelineLog 接口)、`:39` (字段)、`:85-90` 附近 (新锚点方法)、`:173-191` (compute 返回)
- Test: `test/logger-user-action.test.ts:485` 附近（追加到 `describe('故事管道单条日志...')`）

### Step 1: 写测试 - playLatencyDuration 在 pipeline 日志中正确计算

在 `test/logger-user-action.test.ts` 第 485 行（`describe('故事管道单条日志 (StoryPipelineTracker)', ...)` 块的右大括号 `})` 之前）追加：

```typescript
  it('onFirstAudioPlayed: 记录 playLatencyDuration', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_play_latency')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 6000; tracker.onTtsStart(0)
    now = 8000; tracker.onFirstAudioReady()
    now = 8300; tracker.onFirstAudioPlayed(8300)  // 物理出声：工程就绪后 300ms
    now = 9000; tracker.onTtsComplete(0)
    now = 9000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(300)
    spy.mockRestore()
  })
```

### Step 2: 写测试 - onFirstAudioPlayed 重复调用去重

紧接着追加：

```typescript
  it('onFirstAudioPlayed: 重复调用去重, 只记录首次', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_play_latency_dedup')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onFirstAudioReady()
    now = 8300; tracker.onFirstAudioPlayed(8300)
    now = 9000; tracker.onFirstAudioPlayed(9000)  // 重复，忽略
    now = 9000; tracker.onComplete(1, 100)
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(300)  // 仍按 8300-8000
    spy.mockRestore()
  })
```

### Step 3: 写测试 - onPlay 未触发时 playLatencyDuration=0

紧接着追加：

```typescript
  it('onFirstAudioPlayed: 未触发时 playLatencyDuration=0', () => {
    let now = 1000000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const tracker = new StoryPipelineTracker('test_no_play_latency')
    now = 1000; tracker.onRecordStart()
    now = 5000; tracker.onRecordEnd()
    now = 5500; tracker.onAsrResult('测试')
    now = 5500; tracker.onLlmStart()
    now = 8000; tracker.onFirstAudioReady()
    now = 8000; tracker.onComplete(1, 100)
    // 未调用 onFirstAudioPlayed
    tracker.flush()

    const pipelineLog = consoleLogSpy.mock.calls.find(
      (call: any[]) => call[0].includes('] [story_pipeline] |')
    )?.[0]
    const ctx = extractContext(pipelineLog)
    expect(ctx.playLatencyDuration).toBe(0)
    spy.mockRestore()
  })
```

### Step 4: 写测试 - 修正旧测试 1，新增 prepareDuration 期望

第 287-323 行的"成功: 完整管道后所有字段正确"测试需要在 `expect(ctx.prepareDuration).toBe(3000)` 后追加：

```typescript
    expect(ctx.playLatencyDuration).toBe(0)  // 未调用 onFirstAudioPlayed
```

**注意：** 该测试在 `tracker.onFirstAudioReady()` 之后没有调用 `onFirstAudioPlayed`，所以 `playLatencyDuration` 应为 0。

### Step 5: 跑测试，确认 4 个新断言全部 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/logger-user-action.test.ts -t "playLatencyDuration|onFirstAudioPlayed"
```

Expected: 4 个新断言全部失败（`playLatencyDuration` 字段未定义）。已修正的旧测试也失败。

### Step 6: 修改 PipelineLog 接口加 playLatencyDuration 字段

`services/story-pipeline-tracker.ts` line 23 (`prepareDuration: number` 后) 插入：

```typescript
  playLatencyDuration: number
```

### Step 7: 加 firstAudioPlayedTime 字段

line 39 (`private firstAudioReadyTime = 0` 后) 追加：

```typescript
  private firstAudioPlayedTime = 0
```

### Step 8: 加 onFirstAudioPlayed 锚点方法

在 `onFirstAudioReady()` 之后 (line 90 `}` 后) 追加：

```typescript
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

### Step 9: compute() 返回值加 playLatencyDuration

line 188 (`prepareDuration: this.firstAudioReadyTime > 0 ...` 行) 之后追加：

```typescript
      playLatencyDuration: this.firstAudioPlayedTime > 0
        ? this.firstAudioPlayedTime - this.firstAudioReadyTime
        : 0,
```

### Step 10: 跑测试，确认全 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/logger-user-action.test.ts
```

Expected: 所有 logger-user-action 测试通过。

### Step 11: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/story-pipeline-tracker.ts test/logger-user-action.test.ts && git commit -m "feat: StoryPipelineTracker 新增 playLatencyDuration 字段追踪物理出声延迟"
```

---

## Task 2: AudioQueueManager 加 onFirstAudioPlayed 回调（test first）

**Files:**
- Modify: `services/audioQueue.service.ts:13-21` (AudioQueueCallbacks 接口)、`:38` (字段)、`:52` (boundOnPlay 实现)
- Test: `test/audioQueue.test.ts:18` 附近（beforeEach 回调对象）、末尾追加 describe

### Step 1: 写测试 - onPlay 触发时 onFirstAudioPlayed 回调被调用

`test/audioQueue.test.ts` line 18 (`manager = new AudioQueueManager(callbacks)` 行) 之后，找到一个合适位置追加新 describe 块（建议放在 `describe('enabled 开关', ...)` 之前，line 21 之前）：

```typescript
  describe('onFirstAudioPlayed 回调', () => {
    it('首段物理播放时触发 onFirstAudioPlayed', () => {
      const onFirstAudioPlayed = vi.fn()
      const m = new AudioQueueManager({ onFirstAudioPlayed })
      m.addItem(0, 'test')
      m.setAudioReady(0, 'https://test.com/0.mp3')
      // 模拟微信底层物理播放
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio.play()
      expect(onFirstAudioPlayed).toHaveBeenCalledTimes(1)
    })
  })
```

**注意：** `test/audioQueue.test.ts` line 9-17 的 beforeEach 用 `callbacks`（含 onFirstAudioPlayed 字段），但当前对象没这个字段。我们的新测试要单独构造一个 manager 传 `onFirstAudioPlayed`。

### Step 2: 写测试 - 多次 onPlay 只触发一次（currentIndex=0 去重 + 字段去重）

紧接着追加：

```typescript
    it('onPlay 多次触发只回调一次（currentIndex=0 去重）', () => {
      const onFirstAudioPlayed = vi.fn()
      const m = new AudioQueueManager({ onFirstAudioPlayed })
      m.addItem(0, 'test')
      m.setAudioReady(0, 'https://test.com/0.mp3')
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio.play()
      bgAudio.play()  // 第二次忽略
      expect(onFirstAudioPlayed).toHaveBeenCalledTimes(1)
    })
```

### Step 3: 跑测试，确认 2 个测试都 FAIL

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/audioQueue.test.ts -t "onFirstAudioPlayed"
```

Expected: 2 个测试都失败。`onFirstAudioPlayed` 字段在 `AudioQueueCallbacks` 接口未定义，TS 编译错误。

### Step 4: AudioQueueCallbacks 接口加 onFirstAudioPlayed 字段

`services/audioQueue.service.ts` line 13-21 改为：

```typescript
export interface AudioQueueCallbacks {
  onFirstAudioReady?: () => void
  onFirstAudioPlayed?: (timestamp: number) => void
  onAudioReady?: (index: number) => void
  onPlayStart?: (index: number, text: string) => void
  onPlayComplete?: (index: number) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onAllComplete?: () => void
  onPlayWaiting?: (currentIndex: number, total: number) => void
}
```

### Step 5: 加 firstAudioPlayedTime 私有字段

line 38 (`private boundOnPlay: (() => void) | null = null` 前或附近) 追加：

```typescript
  private firstAudioPlayedTime: number = 0
```

### Step 6: 改 boundOnPlay 实现，触发 onFirstAudioPlayed 回调

line 52 (`this.boundOnPlay = () => { this.isPlaying = true }`) 改为：

```typescript
    this.boundOnPlay = () => {
      this.isPlaying = true
      if (this.currentIndex === 0 && this.firstAudioPlayedTime === 0) {
        this.firstAudioPlayedTime = Date.now()
        this.callbacks?.onFirstAudioPlayed?.(this.firstAudioPlayedTime)
      }
    }
```

### Step 7: 跑测试，确认 audioQueue 全 PASS

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run test/audioQueue.test.ts
```

Expected: 所有 audioQueue 测试通过。

### Step 8: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/audioQueue.service.ts test/audioQueue.test.ts && git commit -m "feat: AudioQueueManager 首段物理播放时回调 onFirstAudioPlayed"
```

---

## Task 3: StorySession 透传 onFirstAudioPlayed 给 tracker

**Files:**
- Modify: `services/story-session.ts:65-94` (audioManager 构造回调对象)

### Step 1: 加回调透传

在 `services/story-session.ts` line 89 (`onPlayWaiting: ...` 之前) 插入：

```typescript
      onFirstAudioPlayed: (timestamp: number) => {
        this.pipelineTracker?.onFirstAudioPlayed(timestamp)
      },
```

完整新片段（line 65-94 之间）：

```typescript
    this.audioManager = new AudioQueueManager({
      onFirstAudioReady: () => {
        this.status = MakeStoryStatus.Playing
        this.pipelineTracker?.onFirstAudioReady()
        this.mutedCallback(() => this.callbacks.onFirstAudioReady?.())
      },
      onFirstAudioPlayed: (timestamp: number) => {
        this.pipelineTracker?.onFirstAudioPlayed(timestamp)
      },
      onPlayStart: (index, text) => {
        this.playIndex = index
        logger.info('StorySession', 'PlayStart_TriggerPreload', { index, nextIndex: index + 1, storyId: this.storyId })
        this.mutedCallback(() => this.callbacks.onPlayStart?.(text))
        this.preloadNextParagraph(index + 1)
      },
      // ... 其余不变
    })
```

### Step 2: 跑全部单测，确认无回归

Run:
```bash
cd /data/work/idear/saygoodlight && npx vitest run
```

Expected: 所有测试通过（特别注意 `test/story-session.test.ts` 和 `test/audioQueue.test.ts`）。

### Step 3: Commit

```bash
cd /data/work/idear/saygoodlight && git add services/story-session.ts && git commit -m "feat: StorySession 透传 onFirstAudioPlayed 回调给 pipeline tracker"
```

---

## Task 4: analyze_pipeline.py 加 Play延迟 列 + 收紧阈值

**Files:**
- Modify: `analyze_pipeline.py:79`（表头）、`:95`（数据行）、`:218-234`（detect_anomalies 阈值）

### Step 1: 改 list_stories 表头

`analyze_pipeline.py` line 79:
```python
print(f"{'#':<3} {'日期':<12} {'storyId':<24} {'ASR':<8} {'LLM首段':<8} {'TTS首段':<8} {'首声':<7} {'TTS等待':<8} {'段落':<5} {'状态'}")
```
改为：
```python
print(f"{'#':<3} {'日期':<12} {'storyId':<24} {'ASR':<8} {'LLM首段':<8} {'TTS首段':<8} {'首声':<7} {'Play延迟':<8} {'TTS等待':<8} {'段落':<5} {'状态'}")
```

### Step 2: 改 list_stories 数据行

`analyze_pipeline.py` line 95:
```python
        print(f"{i:<3} {s['date']:<12} {sid:<24} {asr:<8} {llm:<8} {tts:<8} {first:<7} {wait:<8} {paras:<5} {ok}")
```
改为：
```python
        play = fmt_ms(parse_num(ctx.get('playLatencyDuration')))
        print(f"{i:<3} {s['date']:<12} {sid:<24} {asr:<8} {llm:<8} {tts:<8} {first:<7} {play:<8} {wait:<8} {paras:<5} {ok}")
```

### Step 3: 收紧 detect_anomalies 阈值

`analyze_pipeline.py` line 222-234 改为：

```python
        prepare_ms = parse_num(ctx.get('prepareDuration'))
        if prepare_ms is not None and prepare_ms == 0 and ctx.get('success', True):
            reasons.append("首声丢失")
        elif prepare_ms is not None and prepare_ms > 2500:
            reasons.append(f"首声慢 ({fmt_ms(prepare_ms)})")

        play_ms = parse_num(ctx.get('playLatencyDuration'))
        if play_ms is not None and play_ms > 500:
            reasons.append(f"Play延迟高 ({fmt_ms(play_ms)})")

        tts_wait_ms = parse_num(ctx.get('ttsWaitMax'))
        if tts_wait_ms is not None and tts_wait_ms > 1000:
            reasons.append(f"TTS等待长 ({fmt_ms(tts_wait_ms)})")

        llm_ms = parse_num(ctx.get('llmDuration'))
        if llm_ms is not None and llm_ms > 15000:
            reasons.append(f"LLM慢 ({fmt_ms(llm_ms)})")
```

### Step 4: 跑脚本验证 list/anomaly 视图

Run:
```bash
cd /data/work/idear/saygoodlight && python3 analyze_pipeline.py list 5
```
Expected: 表头多 `Play延迟` 列，旧数据列显示 `-`。

```bash
cd /data/work/idear/saygoodlight && python3 analyze_pipeline.py anomaly 5
```
Expected: 输出无报错，5 条故事中无 Play延迟告警（旧数据无 playLatencyDuration 字段）。

### Step 5: Commit

```bash
cd /data/work/idear/saygoodlight && git add analyze_pipeline.py && git commit -m "feat: analyze_pipeline 加 Play延迟列与收紧异常阈值"
```

---

## Task 5: 集成验证（e2e + 提交）

**Files:** 部署 patch_logic 环境

### Step 1: 部署后端

```bash
cd /data/work/idear/saygoodlight && tcb fn code update queryLogs --dir cloudfunctions/queryLogs
```

**注意：** 先 `tcb fn config list queryLogs` 确认环境变量；如果当前是代码+env 一体的配置策略，需用 `tcb fn deploy` 替代（按 AGENTS.md "云函数部署铁律"）。

### Step 2: 部署小程序到 patch_logic

```bash
cd /data/work/idear/saygoodlight && cli preview --project /data/work/idear/saygoodlight
```

### Step 3: 在 patch_logic 环境录一次音

按 `ai_test_runner.js` 模板写 e2e 脚本（`test/pipeline-play-latency.auto.test.js`），流程：
1. `automator.connect({ wsEndpoint: 'ws://localhost:9420' })`（按 `test/AGENTS.md` connect 模式，不启动 IDE）
2. 模拟录音 → ASR → LLM → TTS → 播放
3. 等待 30-40s
4. 调用 `tcb fn invoke queryLogs --params '{"module":"UserAction","action":"story_pipeline","limit":1}'`
5. 验证返回日志的 `playLatencyDuration` 字段 > 0 且 < 500ms
6. 输出 `[TEST_SUCCESS]` 控制台日志（按 test/AGENTS.md "Data over UI"）

**若已有 onPlay 模拟能力可跳过 e2e，直接跑步骤 4-6 验证 analyze_pipeline 脚本能正确显示新字段。**

### Step 4: 跑 analyze 验证新数据有 playLatencyDuration

```bash
cd /data/work/idear/saygoodlight && python3 analyze_pipeline.py list 1
```
Expected: 看到 `playLatencyDuration` 数值（如 100-300ms），不再显示 `-`。

```bash
cd /data/work/idear/saygoodlight && python3 analyze_pipeline.py anomaly 5
```
Expected: 无 Play延迟告警（首条数值应在 < 500ms）。

### Step 5: 若已写 e2e 测试，提交

```bash
cd /data/work/idear/saygoodlight && git add test/pipeline-play-latency.auto.test.js && git commit -m "test: e2e 验证 playLatencyDuration 字段落地"
```

---

## Self-Review

**1. Spec coverage:**

| Spec 要求 | Task |
|---|---|
| `playLatencyDuration` 字段定义 (ms) | Task 1 |
| `onFirstAudioPlayed` 锚点方法 | Task 1 |
| `audioQueue.boundOnPlay` 判断 | Task 2 |
| `AudioQueueCallbacks` 接口 | Task 2 |
| `story-session` 透传 | Task 3 |
| `story.types.ts` 不动 | ✓（不写任何代码） |
| list 列 `Play延迟` | Task 4 |
| 阈值收紧（首声 2.5s, TTS 1s, LLM 15s） | Task 4 |
| 告警 `Play延迟>500ms` | Task 4 |
| 旧数据 `-` 兼容 | Task 4（fmt_ms 处理 None） |
| 单元测试覆盖 | Task 1, Task 2 |
| 集成验证 | Task 5 |

**2. Placeholder scan:** 全文无 TBD/TODO/占位。

**3. Type consistency:**
- `tracker.onFirstAudioPlayed(time: number)` ↔ `audioQueue.onFirstAudioPlayed?: (timestamp: number) => void` ↔ `session` 调用一致
- `PipelineLog.playLatencyDuration: number` ↔ `compute()` 返回值字段名一致
- `firstAudioPlayedTime` 字段名在 audioQueue 和 tracker 一致

**4. Order:** Task 1 → Task 2 → Task 3 → Task 4 → Task 5 严格依赖。

---

## 风险与回滚

- **数据兼容性：** 旧日志无 `playLatencyDuration` 字段 → analyze 脚本显示 `-`（fmt_ms 已处理）
- **onPlay 未触发：** tracker 字段为 0，pipeline 日志 playLatencyDuration=0 → 不告警（被 prepareDuration>0 覆盖）
- **wx-mock play() 触发：** 单元测试中用 `bgAudio.play()` 触发，会按 mock 实现调用 `_listeners.play` 回调 → 测试通过

---

## 提交清单（5 个 commit）

1. `feat: StoryPipelineTracker 新增 playLatencyDuration 字段追踪物理出声延迟`
2. `feat: AudioQueueManager 首段物理播放时回调 onFirstAudioPlayed`
3. `feat: StorySession 透传 onFirstAudioPlayed 回调给 pipeline tracker`
4. `feat: analyze_pipeline 加 Play延迟列与收紧异常阈值`
5. (可选) `test: e2e 验证 playLatencyDuration 字段落地`
