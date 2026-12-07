# TTS Provider 工厂化 + 自定义音色路由修复

日期: 2026-06-21
状态: 设计稿（待用户审阅）
作者: opencode

## 背景

`tts.service.ts` 当前是 413 行的"胖类"，三类 TTS 调用路径（`convertViaCloud` / `convertViaApi` / `convertViaApiWithDynamicVoice`）以 if-else 形式混杂在 `executeConvert` 内：

- **路径 A — edge-tts-proxy**：`provider='cloud'` 时调用，承担内置 5 个角色
- **路径 B — 硅基流动公模**：`provider='api'` 时调用，voice 字段传模型名
- **路径 C — 硅基流动自定义音色**：`customVoiceUri` 非空时调用，通过 `references: [{uri}]` 传 URI

实际播放日志显示（2026-06-21 story_1781975429231）：用户选自定义角色（"贝塔11"）播放，路由断点导致 fall back 到内置 `zh-CN-XiaonuoNeural`，**完全没走路径 C**，最终在 edge-tts-proxy 触发 `rate_limited`（"语音合成服务繁忙，请重试"）。

**断点链路**（`session-manager.ts:240-241` → `voice-role.config.ts:59-62`）：

```
selectedRoleId = 'custom_xxx'
  → getVoiceById('custom_xxx')          // 找不到
  → fallback 'zh-CN-XiaoxiaoNeural'     // 字符串，无 provider
  → ttsService.setConfig({ voice: 'zh-CN-XiaoxiaoNeural' })
  → customVoiceUri 永远为空             // 路径 C 永远走不到
  → executeConvert 走 convertViaCloud   // 调 edge-tts-proxy
```

`services/custom-voice.service.ts:193-209` 的 `getVoiceUriByRoleId()` 函数**已经存在**，但无调用方。

## 目标

1. 把 TTS 调用层抽成 `ITTSProvider` 接口 + 多实现（Cloud + SiliconFlow Public/Custom）
2. Base 抽象类统一重试/退避/错误分类/日志
3. 函数式注入 API key 依赖
4. **修路由断点**：选自定义角色时真正走路径 C（硅基流动 + references）
5. 保留 `TtsService` 现有队列/存储/token 刷新职责（不改这部分业务）

## 非目标

- 不改 `TtsService` 的并发队列逻辑（`taskQueue`/`runningCount`/`maxConcurrent`）
- 不改音频文件存储路径和命名
- 不改 `StorySession` 对外接口（只新增 `customVoiceUri` 字段）
- 不改 `edge-tts-proxy` 云函数本身
- 自定义音色拿不到 URI 时**silently 降级到内置 Xiaoxiao**（与现状一致），不抛错、不做 UI 提示

## 范围

涉及文件（3 改 + 13 新建）：

### 新建（13）
```
services/tts/                           # TTS Provider 子目录（9 个 ts）
  types.ts                              # TtsProviderType, VoiceKind, TTSRequest, TTSResult, TTSError
  interface.ts                          # ITTSProvider
  base.ts                               # BaseTTSProvider（含统一重试/退避/错误分类/日志）
  factory.ts                            # createTTSProvider(config, ctx)
  index.ts                              # 公开 facade（可选，暂不暴露）
  providers/
    cloud-edge-tts.provider.ts          # CloudEdgeTTSProvider
    siliconflow-base.provider.ts        # SiliconFlowBaseTTSProvider（共享 HTTP/错误）
    siliconflow-public.provider.ts      # PublicSiliconFlowTTSProvider
    siliconflow-custom.provider.ts      # CustomSiliconFlowTTSProvider

tests/tts/                              # 关键单测（4 个）
  factory.test.ts
  base.test.ts
  cloud-edge-tts.test.ts
  siliconflow-base.test.ts
```

### 修改
- `services/tts.service.ts` — 改写：保留 facade 外壳，调用 factory
- `services/session-manager.ts` — 改写：新增 `resolveVoiceConfig`，修断点
- `services/voice-role.config.ts` — 保持不变（`getVoiceById` 仍返回 string，路由逻辑迁出到 session-manager）
- `services/story-session.ts` — `SessionConfig` 加 `customVoiceUri?: string` 字段
- `services/story.types.ts` — `MakeStoryCallbacks` 等无变化（保持兼容）

## 架构

```
┌────────────────────────────────────────────────────────────┐
│  session-manager                                           │
│    └─ resolveVoiceConfig(roleId)  async, 修断点            │
└─────────────────────┬──────────────────────────────────────┘
                      │ SessionConfig { voice, customVoiceUri }
                      ▼
┌────────────────────────────────────────────────────────────┐
│  TtsService (facade)  ← 保留：队列/存储/token 刷新         │
│    └─ executeConvert()  →  createTTSProvider(config, ctx)  │
└─────────────────────┬──────────────────────────────────────┘
                      │ ITTSProvider
                      ▼
┌────────────────────────────────────────────────────────────┐
│  BaseTTSProvider (统一重试 3 次 / 退避 1s-2s-4s / 错误分类)│
│    └─ doSynthesize()                                      │
│       ├─ CloudEdgeTTSProvider                             │
│       └─ SiliconFlowBaseTTSProvider                       │
│             ├─ PublicSiliconFlowTTSProvider               │
│             └─ CustomSiliconFlowTTSProvider               │
└────────────────────────────────────────────────────────────┘
```

## 类型体系

```ts
// services/tts/types.ts
export type TtsProviderType = 'cloud' | 'siliconflow'
export type VoiceKind = 'public' | 'custom'

export interface TTSRequest {
  text: string
  voice: string              // provider 内部用的 voice 标识
  speed?: number
}

export interface TTSResult {
  audio: ArrayBuffer
  provider: TtsProviderType
  voiceKind: VoiceKind
  voiceUsed: string          // 实际传给 API 的 voice 标识
  durationMs: number
  bytes: number
  attempt: number            // 第几次重试（1=首次）
}

export type TTSErrorCode =
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'INVALID_PARAM'
  | 'UNAUTHORIZED'
  | 'QUOTA_EXCEEDED'
  | 'UNKNOWN'

export class TTSError extends Error {
  constructor(
    public provider: TtsProviderType,
    public code: TTSErrorCode,
    message: string,
    public retryable: boolean,
    public httpStatus?: number,
    public cause?: unknown
  ) {
    super(message)
    this.name = 'TTSError'
  }
}
```

## 接口与基类

```ts
// services/tts/interface.ts
export interface ITTSProvider {
  readonly name: TtsProviderType
  synthesize(req: TTSRequest): Promise<TTSResult>
}

// services/tts/base.ts
export interface TTSProviderDeps {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

export abstract class BaseTTSProvider implements ITTSProvider {
  abstract readonly name: TtsProviderType
  protected abstract doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: VoiceKind
  }>
  protected abstract classifyError(e: unknown): TTSError

  constructor(protected deps: TTSProviderDeps) {}

  async synthesize(req: TTSRequest): Promise<TTSResult> {
    const start = Date.now()
    let lastErr: TTSError | undefined

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        logger.info('TTS', 'Provider_SynthesizeStart', {
          provider: this.name, attempt, textLength: req.text.length, voice: req.voice
        })
        const { audio, voiceUsed, voiceKind } = await this.doSynthesize(req)
        const result: TTSResult = {
          audio, provider: this.name, voiceKind, voiceUsed,
          durationMs: Date.now() - start,
          bytes: audio.byteLength,
          attempt
        }
        logger.info('TTS', 'Provider_SynthesizeSuccess', {
          provider: this.name, attempt, durationMs: result.durationMs, bytes: result.bytes
        })
        return result
      } catch (e) {
        lastErr = e instanceof TTSError ? e : this.classifyError(e)
        logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', {
          provider: this.name, attempt, code: lastErr.code,
          retryable: lastErr.retryable, message: lastErr.message
        })
        if (!lastErr.retryable || attempt === 3) throw lastErr
        await sleep(this.backoff(attempt))
      }
    }
    throw lastErr!
  }

  protected backoff(attempt: number): number {
    return 1000 * Math.pow(2, attempt - 1)  // 1s, 2s, 4s
  }
}
```

## Provider 实现

### CloudEdgeTTSProvider

```ts
// services/tts/providers/cloud-edge-tts.provider.ts
export class CloudEdgeTTSProvider extends BaseTTSProvider {
  readonly name = 'cloud' as const
  private readonly functionName = 'edge-tts-proxy'

  protected async doSynthesize(req: TTSRequest): Promise<{audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public'}> {
    const openid = wx.getStorageSync('openid') || ''
    const token = (getApp() as any).globalData?.authToken || ''

    const result = await callWithRecovery(this.functionName, {
      text: req.text,
      voice: req.voice,
      speed: req.speed ?? 1.0,
      openid, token
    })

    const cloudResult = result.result
    if (cloudResult instanceof ArrayBuffer) {
      return { audio: cloudResult, voiceUsed: req.voice, voiceKind: 'public' }
    }
    const resp = cloudResult || {}
    if (resp.data instanceof ArrayBuffer) {
      return { audio: resp.data, voiceUsed: req.voice, voiceKind: 'public' }
    }
    if (resp.code === 0 && resp.data?.type === 'Buffer' && Array.isArray(resp.data.data)) {
      return { audio: new Uint8Array(resp.data.data).buffer, voiceUsed: req.voice, voiceKind: 'public' }
    }
    if (resp.code !== 0) {
      throw this.makeBizError(resp.code, resp.msg, resp.error)
    }
    throw new TTSError('cloud', 'UNKNOWN', 'TTS returned no audio data', false)
  }

  private makeBizError(code: number, msg?: string, err?: string): TTSError {
    const detail = msg || err || `cloud TTS error code=${code}`
    if (code === 401 || detail.includes('token')) {
      return new TTSError('cloud', 'UNAUTHORIZED', detail, true)
    }
    if (code === 429 || detail.includes('繁忙') || detail.includes('rate')) {
      return new TTSError('cloud', 'RATE_LIMITED', detail, true)
    }
    return new TTSError('cloud', 'UNKNOWN', detail, true, code)
  }

  protected classifyError(e: unknown): TTSError {
    if (e instanceof TTSError) return e
    const msg = String((e as any)?.message || e)
    if (msg.includes('token') || msg.includes('401')) {
      return new TTSError('cloud', 'UNAUTHORIZED', msg, true, undefined, e)
    }
    if (msg.includes('rate') || msg.includes('繁忙') || msg.includes('429')) {
      return new TTSError('cloud', 'RATE_LIMITED', msg, true, undefined, e)
    }
    if (msg.includes('network') || msg.includes('fail')) {
      return new TTSError('cloud', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('cloud', 'UNKNOWN', msg, true, undefined, e)
  }
}
```

### SiliconFlow Base + Public + Custom

```ts
// services/tts/providers/siliconflow-base.provider.ts
export abstract class SiliconFlowBaseTTSProvider extends BaseTTSProvider {
  readonly name = 'siliconflow' as const
  protected readonly baseUrl = 'https://api.siliconflow.cn'
  protected readonly model = 'FunAudioLLM/CosyVoice2-0.5B'

  protected async getApiKey(): Promise<string> {
    const key = await this.deps.getApiKey('siliconflow')
    if (!key) {
      throw new TTSError('siliconflow', 'INVALID_PARAM', 'API key not configured', false)
    }
    return key
  }

  protected async callSiliconflow(req: TTSRequest, body: Record<string, any>): Promise<ArrayBuffer> {
    const apiKey = await this.getApiKey()
    const response = await new Promise<any>((resolve, reject) => {
      (wx as any).request({
        url: `${this.baseUrl}/v1/audio/speech`,
        method: 'POST',
        responseType: 'arraybuffer',
        header: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        data: body,
        success: (res: any) => resolve(res.data),
        fail: reject
      })
    })
    if (!response || (response as any).byteLength === 0) {
      throw new TTSError('siliconflow', 'UNKNOWN', 'TTS returned empty audio data', true)
    }
    return response
  }

  protected classifyError(e: unknown): TTSError {
    if (e instanceof TTSError) return e
    const msg = String((e as any)?.message || e)
    if (msg.includes('401') || msg.includes('unauthorized')) {
      return new TTSError('siliconflow', 'UNAUTHORIZED', msg, false, undefined, e)
    }
    if (msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) {
      return new TTSError('siliconflow', 'RATE_LIMITED', msg, true, undefined, e)
    }
    if (msg.includes('network') || msg.includes('timeout')) {
      return new TTSError('siliconflow', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('siliconflow', 'UNKNOWN', msg, true, undefined, e)
  }
}

// services/tts/providers/siliconflow-public.provider.ts
export class PublicSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public'}> {
    const audio = await this.callSiliconflow(req, {
      model: this.model,
      voice: req.voice,
      input: req.text,
      response_format: 'mp3',
      speed: req.speed ?? 1.0
    })
    return { audio, voiceUsed: req.voice, voiceKind: 'public' }
  }
}

// services/tts/providers/siliconflow-custom.provider.ts
export class CustomSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{audio: ArrayBuffer; voiceUsed: string; voiceKind: 'custom'}> {
    const voiceUri = req.voice
    const audio = await this.callSiliconflow(req, {
      model: this.model,
      voice: '',
      input: req.text,
      response_format: 'mp3',
      speed: req.speed ?? 1.0,
      references: [{ uri: voiceUri }]
    })
    return { audio, voiceUsed: voiceUri, voiceKind: 'custom' }
  }
}
```

## 工厂

```ts
// services/tts/factory.ts
export interface FactoryContext {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

export function createTTSProvider(config: TtsConfig, ctx: FactoryContext): ITTSProvider {
  if (config.customVoiceUri) {
    return new CustomSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
  }
  switch (config.provider) {
    case 'cloud':
      return new CloudEdgeTTSProvider({ getApiKey: ctx.getApiKey })
    case 'api':
      return new PublicSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
    default:
      throw new TTSError('cloud', 'INVALID_PARAM', `Unknown provider: ${(config as any).provider}`, false)
  }
}
```

**路由决策表**：

| `TtsConfig` 输入 | 走的 provider | HTTP / 云函数 |
|---|---|---|
| `customVoiceUri` 非空 | `CustomSiliconFlowTTSProvider` | `POST /v1/audio/speech` + `references:[{uri}]` |
| `provider='cloud'` | `CloudEdgeTTSProvider` | `wx.cloud.callFunction('edge-tts-proxy')` |
| `provider='api'` | `PublicSiliconFlowTTSProvider` | `POST /v1/audio/speech` + `voice:<公模名>` |
| 其他 | 抛 `INVALID_PARAM` | — |

## session-manager 路由断点修复

```ts
// services/session-manager.ts
import { getVoiceUriByRoleId } from './custom-voice.service'
import { getVoiceRoleById, DEFAULT_ROLE_ID } from './voice-role.config'

async function resolveVoiceConfig(roleId: string): Promise<{
  ttsVoiceId: string
  customVoiceUri?: string
  provider: 'cloud' | 'siliconflow'
}> {
  if (roleId.startsWith('custom_')) {
    const uri = await getVoiceUriByRoleId(roleId)
    if (uri) {
      logger.info('SessionManager', 'VoiceConfig_Custom', { roleId, voiceUri: uri })
      return { ttsVoiceId: 'siliconflow-custom', customVoiceUri: uri, provider: 'siliconflow' }
    }
    logger.warn('SessionManager', 'VoiceConfig_CustomNotFound_Fallback', { roleId })
  }
  const role = getVoiceRoleById(roleId)
  return {
    ttsVoiceId: role?.voice || 'zh-CN-XiaoxiaoNeural',
    provider: 'cloud'
  }
}

private async onValidInputInternal(text: string): Promise<void> {
  // ...中断逻辑省略...

  const selectedRoleId = wx.getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
  const voiceConfig = await resolveVoiceConfig(selectedRoleId)

  const config: SessionConfig = {
    callbacks: wrappedCallbacks,
    llmConfig: this.llmConfig,
    playbackSpeed: wx.getStorageSync('playbackSpeed') || 1.0,
    openid: this.openid,
    token: this.token,
    prompt: text,
    pipelineTracker: this.pipelineTracker || undefined,
    storyId: this.pipelineTracker?.getStoryId(),
    voice: voiceConfig.ttsVoiceId,
    customVoiceUri: voiceConfig.customVoiceUri          // 新增
  }

  this.activeSession = new StorySession(config)
  this.activeSession.startGeneration(text)
}
```

`StorySession` 收到 `customVoiceUri` 后透传给 `TtsService.setConfig({ customVoiceUri })`。

**降级策略**：`resolveVoiceConfig` 拿不到 URI 时**降级到内置 Xiaoxiao**（与现状一致），不抛错。这保证自定义音色服务不可用时故事仍能播放（用默认音色）。

## tts.service.ts 改造

**保留**（不动的部分）：
- 构造函数、`taskQueue` / `runningCount` / `maxConcurrent` / `isProcessing` / `pendingIndices`
- `processQueue`（并发调度）
- `preloadOne`（去重 + 队列 + 回调）
- `clearPending`（取消所有）
- `saveAudioBuffer`（写本地 mp3）
- `convertBatch`（批量入口）
- `token 失效刷新逻辑`（从 `getAuth` 云函数刷新 token 后重试，**仅 cloud 路径**——保持现状）

**删除**：
- `convertViaCloud`（由 `CloudEdgeTTSProvider.doSynthesize` 替代）
- `convertViaApi`（由 `PublicSiliconFlowTTSProvider.doSynthesize` 替代）
- `convertViaApiWithDynamicVoice`（由 `CustomSiliconFlowTTSProvider.doSynthesize` 替代）

**改造 `executeConvert`**：

```ts
private async executeConvert(text: string, index: number, storyId: string): Promise<string> {
  logger.info('TTS', 'ExecuteConvert', {
    index, storyId, provider: this.config.provider,
    voice: this.config.voice, speed: this.config.speed,
    customVoiceUri: this.config.customVoiceUri
  })

  const provider = createTTSProvider(this.config, {
    getApiKey: async (p) => {
      if (p === 'siliconflow') {
        let key = getCachedApiKey('siliconflow')
        if (!key) key = await preloadApiKey('siliconflow')
        return key
      }
      return null
    }
  })

  const voice = this.config.customVoiceUri || this.config.voice
  const result = await provider.synthesize({ text, voice, speed: this.config.speed })

  return this.saveAudioBuffer(result.audio, storyId, index)
}
```

**Token 刷新处理**（保持现状，不下沉到 provider）：
- `convertViaCloud` 中现有的 `if (token 失效) → sleep 400ms → 调 getAuth → 重试` 逻辑抽到 `executeConvert` 的一个独立包装方法 `executeWithTokenRecovery`
- 仍只对 `provider='cloud'` 路径生效，硅基流动不经过此逻辑
- 或更简单：保留 `executeConvert` 里的 token 失效分支判断（顶层 if-else）

我倾向**简单版**：在 `executeConvert` 顶部加 token 失效重试包装：

```ts
private async executeConvert(text: string, index: number, storyId: string): Promise<string> {
  try {
    return await this.executeConvertCore(text, index, storyId)
  } catch (e: any) {
    if (this.config.provider === 'cloud' && this.isTokenExpired(e)) {
      return this.refreshTokenAndRetry(text, index, storyId)
    }
    throw e
  }
}
```

具体重试细节不在本设计展开，实现时再定。

## 错误处理

### 错误分类

| code | 触发 | retryable | 处理位置 |
|---|---|---|---|
| `RATE_LIMITED` | HTTP 429 / "繁忙" / "rate limit" | 是 | Base 重试 1s/2s/4s |
| `NETWORK` | 网络失败 / 5xx | 是 | Base 重试 |
| `UNAUTHORIZED` | HTTP 401 / "token 无效" | 是（但需 facade 刷 token） | Base 重试 + facade 刷 token |
| `INVALID_PARAM` | HTTP 4xx 非 401 | 否 | Base 立即抛 |
| `QUOTA_EXCEEDED` | 配额用完 | 否 | Base 立即抛 |
| `UNKNOWN` | 其他 | 是（保守） | Base 重试 |

### Base 行为

- 每次重试前 `logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', { provider, attempt, code, retryable, message })`
- 非 retryable 错误 / 第 3 次仍失败 → 抛 `TTSError`
- 成功时 `logger.info('TTS', 'Provider_SynthesizeSuccess', { provider, attempt, durationMs, bytes })`

### Facade 额外处理

- `TtsService.executeConvert` 捕获 `TTSError` 时 `logger.error('TTS', 'ExecuteConvert_Failed', e, { provider: e.provider, code: e.code, index, storyId })`
- Cloud 路径 token 失效 → facade 刷 token 后重试（**仅一次**，失败则抛）

## 日志规范

按 `log-std.md` 结构化日志：

| 场景 | logger 调用 | 关键 context |
|---|---|---|
| 工厂分发 | `logger.info('TTS', 'Factory_Dispatch', { provider, voiceKind })` | provider, voiceKind |
| Provider 开始 | `logger.info('TTS', 'Provider_SynthesizeStart', ...)` | provider, attempt, textLength, voice |
| Provider 成功 | `logger.info('TTS', 'Provider_SynthesizeSuccess', ...)` | provider, attempt, durationMs, bytes |
| Provider 重试 | `logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', ...)` | provider, attempt, code, retryable, message |
| Provider 失败 | `logger.error('TTS', 'Provider_SynthesizeFailed', err, ...)` | provider, code, attempt, voiceUsed |
| 路由解析 | `logger.info('SessionManager', 'VoiceConfig_Resolved', ...)` | roleId, ttsVoiceId, customVoiceUri, provider |
| 自定义音色未找到 | `logger.warn('SessionManager', 'VoiceConfig_CustomNotFound_Fallback', ...)` | roleId |
| TtsService 顶层失败 | `logger.error('TTS', 'ExecuteConvert_Failed', err, ...)` | provider, code, index, storyId |

## 测试

### tests/tts/factory.test.ts

```ts
import { createTTSProvider } from '../../services/tts/factory'

test('customVoiceUri 非空 → CustomSiliconFlowTTSProvider', () => {
  const p = createTTSProvider(
    { provider: 'api', voice: 'any', customVoiceUri: 'speech:abc' } as any,
    { getApiKey: async () => 'key' }
  )
  expect(p.name).toBe('siliconflow')
})

test('provider=cloud + 无 customVoiceUri → CloudEdgeTTSProvider', () => {
  const p = createTTSProvider(
    { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural' } as any,
    { getApiKey: async () => 'key' }
  )
  expect(p.name).toBe('cloud')
})

test('provider=api + 无 customVoiceUri → PublicSiliconFlowTTSProvider', () => {
  const p = createTTSProvider(
    { provider: 'api', voice: 'FunAudioLLM/...' } as any,
    { getApiKey: async () => 'key' }
  )
  expect(p.name).toBe('siliconflow')
})
```

### tests/tts/base.test.ts

```ts
test('成功时 attempt=1', async () => {
  const p = new TestProvider({ getApiKey: async () => 'k' }, /* doSynthesize always success */)
  const r = await p.synthesize({ text: 'hi', voice: 'v' })
  expect(r.attempt).toBe(1)
})

test('retryable 错误重试 3 次后抛', async () => {
  let calls = 0
  const p = new TestProvider({ getApiKey: async () => 'k' }, () => {
    calls++
    throw new TTSError('cloud', 'RATE_LIMITED', 'x', true)
  })
  await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('RATE_LIMITED')
  expect(calls).toBe(3)
})

test('非 retryable 错误立即抛', async () => {
  let calls = 0
  const p = new TestProvider({ getApiKey: async () => 'k' }, () => {
    calls++
    throw new TTSError('cloud', 'INVALID_PARAM', 'x', false)
  })
  await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('INVALID_PARAM')
  expect(calls).toBe(1)
})

test('指数退避：1s, 2s, 4s', async () => {
  // mock sleep，记录调用
})
```

### tests/tts/cloud-edge-tts.test.ts

```ts
test('ArrayBuffer 直接返回', async () => { /* mock callWithRecovery 返回 ArrayBuffer */ })
test('Buffer 包装格式解析', async () => { /* mock 返回 {code:0, data:{type:"Buffer", data:[1,2,3]}} */ })
test('code !== 0 抛 TTSError', async () => { /* mock 返回 {code:-1, msg:"busy"} */ })
test('token 失效归类 UNAUTHORIZED + retryable', async () => { /* mock 返回 {code:401} */ })
test('429 归类 RATE_LIMITED + retryable', async () => { /* mock 返回 {code:429} */ })
```

### tests/tts/siliconflow-base.test.ts

```ts
test('401 → UNAUTHORIZED 不重试', async () => { /* mock request fail 401 */ })
test('429 → RATE_LIMITED 重试', async () => { /* mock request fail 429 */ })
test('空音频 → UNKNOWN retryable', async () => { /* mock 返回空 ArrayBuffer */ })
test('正常返回 audio + voiceKind=public', async () => { /* mock 成功 */ })
test('Custom: 传 references 而不是 voice', async () => { /* mock request 抓取 data.body */ })
```

## 风险与限制

1. **session-manager 改为 async**：`onValidInputInternal` 内部需要 `await resolveVoiceConfig`，对调用方（`startSessionFromPrompt`）无影响（已是 async 链）
2. **`getVoiceUriByRoleId` 网络依赖**：自定义音色列表从云函数 `voice-manager` 加载，断网时降级到内置 Xiaoxiao（与现状一致）
3. **API key 时延**：工厂 `getApiKey` 首次调用需要从云配置 fetch，纳入重试退避时可能让首段音频变慢。考虑在 session-manager 初始化时 `preloadApiKey` 预热
4. **重试 3 次 + 退避 1s/2s/4s**：在并发队列下可能导致**最坏情况 7 秒延迟 × 3 并发**。若 edge-tts-proxy 持续 rate_limited，应让 facade 上层决定是否放弃（监听 `TtsCallbacks.onError`）
5. **API 字段格式**：硅基流动自定义音色 `references:[{uri}]` 格式与文档一致，但**未经新账号实测**。若失败，`CustomSiliconFlowTTSProvider` 的 classifyError 会捕获并归类
6. **测试 mock**：`(wx as any).request` / `wx.cloud.callFunction` 是全局副作用，需要在 vitest 的 `vi.mock()` / `beforeEach` 中 mock 替换

## 实施步骤

1. 新建 `services/tts/types.ts` / `interface.ts` / `base.ts`
2. 新建 `services/tts/providers/` 四个 provider
3. 新建 `services/tts/factory.ts`
4. 新建 `services/tts/index.ts` 公开 facade
5. 改写 `services/tts.service.ts` 调 factory（保留队列/存储/token 刷新）
6. 改造 `services/session-manager.ts`：新增 `resolveVoiceConfig`，改 `onValidInputInternal`
7. 改造 `services/story-session.ts`：`SessionConfig` 加 `customVoiceUri`
8. 写 `tests/tts/` 关键单测
9. 手动验证：选内置角色（xiaoxiao）+ 选自定义角色（贝塔11） 各播放一次故事
10. 部署：`tcb fn code update edge-tts-proxy`（如果需要修改云函数，否则只发小程序）

## 文件变更清单

### 新建（13）
源码（9）：
- `services/tts/types.ts`
- `services/tts/interface.ts`
- `services/tts/base.ts`
- `services/tts/factory.ts`
- `services/tts/index.ts`（可选，暂不暴露独立入口）
- `services/tts/providers/cloud-edge-tts.provider.ts`
- `services/tts/providers/siliconflow-base.provider.ts`
- `services/tts/providers/siliconflow-public.provider.ts`
- `services/tts/providers/siliconflow-custom.provider.ts`

测试（4）：
- `tests/tts/factory.test.ts`
- `tests/tts/base.test.ts`
- `tests/tts/cloud-edge-tts.test.ts`
- `tests/tts/siliconflow-base.test.ts`

### 修改（3）
- `services/tts.service.ts`（facade 化，调用 factory）
- `services/session-manager.ts`（新增 `resolveVoiceConfig`，修路由断点）
- `services/story-session.ts`（`SessionConfig` 增 `customVoiceUri?: string`）
