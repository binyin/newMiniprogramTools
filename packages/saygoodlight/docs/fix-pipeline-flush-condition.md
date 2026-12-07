# 修复 StoryPipelineTracker.flush() 判定条件

## 问题描述

`services/story-pipeline-tracker.ts:228` 的 `flush()` 用"录音时长 > 0"作为是否输出 pipeline 日志的判据,**未校验 ASR 文本是否实际产生**,导致:

- 用户录音后立即取消(**未调用 `onAsrResult`**),`asrText` 仍为 `''`
- 两次 `Date.now()` 跨毫秒时 `releaseTime > recordStartTime` 成立 → 错误输出 pipeline 日志
- 同毫秒则不输出

这是 flaky 测试 `取消/无效输入: 不产生 pipeline 日志` 的根因,也是**生产代码 bug**:用户取消录音时会产生一条 `success:true`(或随 error 状态)的脏 pipeline 日志,污染数据分析。

## 现状代码

```ts
// services/story-pipeline-tracker.ts:224
flush(): void {
  if (this.flushed) return
  this.flushed = true

  const hasAsr = this.releaseTime > 0 && this.releaseTime > this.recordStartTime
  const hasText = this.asrText !== '' && this.releaseTime === 0
  if (!hasAsr && !hasText) return
  // ...输出日志
}
```

`hasAsr` 只看录音时长,没看 `asrText` 是否非空。

## 场景矩阵(方案 A')

| 场景 | asrText | error | 结果 |
|---|---|---|---|
| 录音取消未 destroy(flaky 用例) | '' | '' | return ✓ 修复 |
| 录音中途 destroy | '' | 'pipeline_abandoned:destroyed' | 输出 ✓ 保留数据 |
| 故事被替换(session.destroy) | 非空 | 'pipeline_abandoned:replaced' | 输出 ✓ |
| 正常完成 | 非空 | '' | 输出 ✓ |
| LLM/TTS 错误(handleError) | 非空 | 错误信息 | 输出 ✓ |
| [IGNORE] 输入 | 非空 | 'ignored_input' | 输出 ✓ |
| 文字输入(无录音) | 非空 | '' | 输出 ✓ |
| ASR 返回空字符串(<7字被拦截) | '' | '' | return(被上游拦截,不会到 flush) |

## 方案对比

### 方案 A(初版,有缺陷):`hasAsr` 增加 `asrText !== ''` 校验

```ts
if (this.asrText === '') return
```

- **缺陷**:会丢失"录音中途退出"的会话统计。`session-manager.ts:408-409` 的 `destroy()` 在用户录音中、ASR 未返回时退出页面,会触发 `onAbandoned('destroyed')` → `flush()`,此时 `asrText=''` 但 `error='pipeline_abandoned: destroyed'`。方案 A 会跳过这条有价值的异常会话日志。

### 方案 A'(修正,最终采用):`asrText` 与 `error` 双放行

```ts
if (this.asrText === '' && !this.error) return
```

语义:**有有效输入(`asrText` 非空)或异常终止(`error` 非空)才输出**;两者皆空(纯录音取消未 destroy)才丢弃。

依据:`onAbandoned`/`onError` 均会先设 `error` 再 `flush`;正常流程 `asrText` 在 `markPipelineInput`(`session-manager.ts:266-278`)中于 `onLlmStart` 之前设置,凡走到 LLM 阶段的路径 `asrText` 必非空。

### 方案 B:新增 `asrCompleted` 标志位

```ts
private asrCompleted = false
onAsrResult(text) { ...; this.asrCompleted = true }
onTextInput(text) { ...; this.asrCompleted = true }
flush() {
  const hasAsr = this.asrCompleted && this.releaseTime > 0
  const hasText = this.asrCompleted && this.releaseTime === 0
  if (!hasAsr && !hasText) return
}
```

- **优点**:精确区分"ASR 完成(含空串)"和"未调 ASR"
- **缺点**:多一个状态字段;且"ASR 返回空串"在生产流程中会先走 tooShort 错误路径,不会到 flush,区分价值低

### 选择:方案 A

生产流程中 `onAsrResult('')` 会被上游 `<7字` 校验拦截走 `onError`,不会触发 `flush`。方案 A 的简化判定在所有真实路径上行为正确,改动最小。

## 影响的测试用例验证

| 测试 | 调用序列 | 方案 A 结果 |
|---|---|---|
| 取消/无效输入(失败用例) | start,end,flush | `asrText=''` → return ✓ |
| 成功:完整管道 | start,end,asr('小兔子'),llm,...,flush | `asrText!=''` → 输出 ✓ |
| 成功:多段落 TTS | start,end,asr('三个小故事'),...,flush | 输出 ✓ |
| 失败:onError | start,end,asr('故事'),llm,onError,flush | 输出 ✓ |
| 放弃:onAbandoned | start,end,asr('老故事'),llm,onAbandoned | 输出 ✓ |
| 应追踪 TTS 等待 | start,end,firstAudioReady,...,flush | `asrText=''` → return,但此测试只断言 ttsWaitMax,find 返回 undefined 时 `extractContext({})` 返回 {},`ctx.ttsWaitMax` 为 undefined ≠ 3000,**会失败** ⚠️ |
| onTextInput:无录音 flush | onTextInput('小猫钓鱼'),...,flush | `asrText!=''`,releaseTime=0 → 输出 ✓ |
| 重复 flush 幂等 | start,end,asr,llm,onComplete,flush,flush | 第一次输出,第二次 flushed=true return ✓ |

⚠️ **"应追踪 TTS 等待时长" 和 "应取最大等待时长" 两个测试需要审视**:它们调用了 `onRecordStart/onRecordEnd` 但**没调 `onAsrResult`**,然后断言 pipeline 日志存在。方案 A 下这两个测试会失败。

## 测试同步调整

上述两个"应追踪 TTS 等待"测试序列不完整(缺 ASR 步骤),与方案 A 的新判定不兼容。有两种处理:

1. **补全测试序列**:在 `onRecordEnd` 后加 `tracker.onAsrResult('测试')`,让 `asrText` 非空,符合真实流程(录音→识别→等待 TTS)
2. **保持测试聚焦**:这两个测试只验证 ttsWaitMax 字段,不应依赖 flush 输出。可改为直接断言 tracker 内部状态(但内部字段是 private)

**推荐处理 1**:补 `onAsrResult('测试')`,最贴近真实流程,改动小。

## 改动清单

1. `services/story-pipeline-tracker.ts:228-230` —— `flush()` 判定改为 `if (this.asrText === '' && !this.error) return`
2. `test/logger-user-action.test.ts:442-443`(应追踪 TTS 等待)—— `onRecordEnd` 后加 `tracker.onAsrResult('测试')`
3. `test/logger-user-action.test.ts:466-467`(应取最大等待时长)—— 同上

## 验证

- `npm test` 全量通过(含原 flaky 用例)
- 连续运行 3 次,确认无 flaky
