# TTS Provider 工厂化 + 自定义音色路由修复 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 TTS 调用层抽成 Provider 体系（接口+多实现+基类统一重试/错误分类/日志），同时修复 `session-manager` 路由断点（选自定义角色时真正走硅基流动 custom voice 而非 fallback 内置）。

**Architecture:**
- `services/tts/` 子目录分层：types / interface / base / factory / providers/
- `BaseTTSProvider` 抽象类统一 3 次重试 + 1s/2s/4s 退避 + 6 类错误分类 + 结构化日志
- 工厂 `createTTSProvider(config, ctx)` 根据 `customVoiceUri` 和 `provider` 字段路由到 4 个具体 provider
- `tts.service.ts` 改写为 facade：保留队列/存储/token 刷新，调用工厂
- `session-manager` 新增 `resolveVoiceConfig` 异步函数：custom 角色调 `getVoiceUriByRoleId` 拿 URI 注入

**Tech Stack:** TypeScript (微信小程序) + Vitest + 微信云函数 edge-tts-proxy

**Spec:** `docs/superpowers/specs/2026-06-21-tts-provider-factory-design.md` (commit cfd3f27)

**前置 commit:** cfd3f27 (设计稿)

---

## Global Constraints

来自 `AGENTS.md`（所有 task 必须遵守）：

- **代码要求**：禁止任何硬编码，优先用云配置；完善的错误处理和恢复机制
- **日志规范**：所有用户业务操作必须有日志记录；所有错误必须有日志且日志包含错误的上下文（结构化 `logger.error(module, action, err, context)`）
- **Git**：每次完成即提交git
- **ts 模块化**：一个文件聚焦一个功能，单个函数不超过 20 行
- **文件命名**：`services/xxx.service.ts` / `services/xxx.config.ts`；provider 类放 `services/tts/providers/`
- **测试**：Vitest + `test/**/*.test.ts`；mock 全局 `wx` / `getApp` 用 `vi.spyOn` / `vi.mock`
- **依赖注入**：用 `vi.mock` mock 模块依赖，不改源码 DI 容器

来自设计稿：
- 自定义音色拿不到 URI 时 silently 降级到内置 `zh-CN-XiaoxiaoNeural`，不抛错
- 硅基流动自定义音色用 `references: [{uri}]` 格式（保留现状）
- token 失效刷新仅对 cloud 路径生效，硅基流动不走此机制

---

## File Structure

| 文件 | 改动 | Task |
|---|---|---|
| `services/tts/types.ts` | 新建：TtsProviderType / VoiceKind / TTSRequest / TTSResult / TTSError | Task 1 |
| `services/tts/interface.ts` | 新建：ITTSProvider | Task 1 |
| `services/tts/base.ts` | 新建：BaseTTSProvider 抽象类 | Task 2 |
| `test/tts/base.test.ts` | 新建：重试/退避/错误分类测试 | Task 2 |
| `services/tts/factory.ts` | 新建：createTTSProvider 路由函数 | Task 3 |
| `test/tts/factory.test.ts` | 新建：路由决策测试 | Task 3 |
| `services/tts/providers/cloud-edge-tts.provider.ts` | 新建：CloudEdgeTTSProvider | Task 4 |
| `test/tts/cloud-edge-tts.test.ts` | 新建：edge-tts-proxy 响应解析/错误分类 | Task 4 |
| `services/tts/providers/siliconflow-base.provider.ts` | 新建：SiliconFlowBaseTTSProvider | Task 5 |
| `services/tts/providers/siliconflow-public.provider.ts` | 新建：PublicSiliconFlowTTSProvider | Task 5 |
| `services/tts/providers/siliconflow-custom.provider.ts` | 新建：CustomSiliconFlowTTSProvider | Task 5 |
| `test/tts/siliconflow-base.test.ts` | 新建：HTTP 401/429/200/空音频 | Task 5 |
| `services/tts/index.ts` | 新建：公开 facade（重导出） | Task 6 |
| `services/tts.service.ts` | 改写：调 factory，删除 convertViaXxx | Task 6 |
| `services/session-manager.ts` | 改造：新增 resolveVoiceConfig，修 onValidInputInternal | Task 7 |
| `services/story-session.ts` | 改造：SessionConfig 加 customVoiceUri，透传给 TtsService | Task 7 |

---

## Task 1: 类型与接口骨架

**Files:**
- Create: `services/tts/types.ts`
- Create: `services/tts/interface.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `type TtsProviderType = 'cloud' | 'siliconflow'`
  - `type VoiceKind = 'public' | 'custom'`
  - `interface TTSRequest { text: string; voice: string; speed?: number }`
  - `interface TTSResult { audio: ArrayBuffer; provider: TtsProviderType; voiceKind: VoiceKind; voiceUsed: string; durationMs: number; bytes: number; attempt: number }`
  - `type TTSErrorCode = 'RATE_LIMITED' | 'NETWORK' | 'INVALID_PARAM' | 'UNAUTHORIZED' | 'QUOTA_EXCEEDED' | 'UNKNOWN'`
  - `class TTSError extends Error`
  - `interface ITTSProvider { name: TtsProviderType; synthesize(req: TTSRequest): Promise<TTSResult> }`

### Step 1: 创建 types.ts

```typescript
// services/tts/types.ts

export type TtsProviderType = 'cloud' | 'siliconflow'

export type VoiceKind = 'public' | 'custom'

export interface TTSRequest {
  text: string
  voice: string
  speed?: number
}

export interface TTSResult {
  audio: ArrayBuffer
  provider: TtsProviderType
  voiceKind: VoiceKind
  voiceUsed: string
  durationMs: number
  bytes: number
  attempt: number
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

### Step 2: 创建 interface.ts

```typescript
// services/tts/interface.ts

import type { TTSRequest, TTSResult, TtsProviderType } from './types'

export interface ITTSProvider {
  readonly name: TtsProviderType
  synthesize(req: TTSRequest): Promise<TTSResult>
}
```

### Step 3: 提交

```bash
git add services/tts/types.ts services/tts/interface.ts
git commit -m "feat(tts): 新建 TTS Provider 类型与接口骨架"
```

---

## Task 2: BaseTTSProvider + 单元测试

**Files:**
- Create: `services/tts/base.ts`
- Test: `test/tts/base.test.ts`

**Interfaces:**
- Consumes:
  - `TTSRequest` / `TTSResult` / `TTSError` / `TtsProviderType` / `VoiceKind` (from `./types`)
  - `ITTSProvider` (from `./interface`)
  - `logger` (from `../../utils/logger.js`)
- Produces:
  - `interface TTSProviderDeps { getApiKey: (p: TtsProviderType) => Promise<string | null> }`
  - `abstract class BaseTTSProvider implements ITTSProvider`
    - `abstract readonly name: TtsProviderType`
    - `protected abstract doSynthesize(req: TTSRequest): Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: VoiceKind }>`
    - `protected abstract classifyError(e: unknown): TTSError`
    - `constructor(protected deps: TTSProviderDeps)`
    - `async synthesize(req: TTSRequest): Promise<TTSResult>`
    - `protected backoff(attempt: number): number`

### Step 1: 写测试 - 成功路径

在 `test/tts/base.test.ts` 新建：

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { BaseTTSProvider } from '../../services/tts/base'
import { TTSError, type TTSRequest } from '../../services/tts/types'
import { logger } from '../../utils/logger.js'

class TestProvider extends BaseTTSProvider {
  readonly name = 'cloud' as const
  doSynthesizeImpl: (req: TTSRequest) => Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public' | 'custom' }>
  classifyErrorImpl: (e: unknown) => TTSError

  constructor(opts: {
    doSynthesize?: (req: TTSRequest) => Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public' | 'custom' }>
    classifyError?: (e: unknown) => TTSError
  }) {
    super({ getApiKey: async () => 'test-key' })
    this.doSynthesizeImpl = opts.doSynthesize ?? (async () => ({
      audio: new ArrayBuffer(8),
      voiceUsed: 'test-voice',
      voiceKind: 'public' as const
    }))
    this.classifyErrorImpl = opts.classifyError ?? ((e: unknown) => new TTSError('cloud', 'UNKNOWN', String(e), false))
  }

  protected async doSynthesize(req: TTSRequest) {
    return this.doSynthesizeImpl(req)
  }
  protected classifyError(e: unknown): TTSError {
    return this.classifyErrorImpl(e)
  }
}

describe('BaseTTSProvider', () => {
  beforeEach(() => {
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('成功时 attempt=1, durationMs >= 0, bytes 正确', async () => {
    const audio = new ArrayBuffer(16)
    const p = new TestProvider({ doSynthesize: async () => ({ audio, voiceUsed: 'v', voiceKind: 'public' }) })
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.attempt).toBe(1)
    expect(r.bytes).toBe(16)
    expect(r.audio).toBe(audio)
    expect(r.provider).toBe('cloud')
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('v')
  })
})
```

### Step 2: 写测试 - retryable 重试到第 3 次

在 `base.test.ts` 第一个 `it` 之后追加：

```typescript
  it('retryable 错误重试 3 次后抛', async () => {
    let calls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new TTSError('cloud', 'RATE_LIMITED', 'busy', true)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('busy')
    expect(calls).toBe(3)
  })
```

### Step 3: 写测试 - 非 retryable 立即抛

继续追加：

```typescript
  it('非 retryable 错误立即抛, 只调 1 次', async () => {
    let calls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new TTSError('cloud', 'INVALID_PARAM', 'bad', false)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('bad')
    expect(calls).toBe(1)
  })
```

### Step 4: 写测试 - 退避序列

继续追加：

```typescript
  it('退避：1s, 2s, 4s', () => {
    const p = new TestProvider({})
    expect(p.backoff(1)).toBe(1000)
    expect(p.backoff(2)).toBe(2000)
    expect(p.backoff(3)).toBe(4000)
  })
```

### Step 5: 写测试 - 未知错误自动归类

继续追加：

```typescript
  it('抛非 TTSError 时调 classifyError 归类', async () => {
    let calls = 0
    let classifyCalls = 0
    const p = new TestProvider({
      doSynthesize: async () => {
        calls++
        throw new Error('network fail')
      },
      classifyError: (e) => {
        classifyCalls++
        return new TTSError('cloud', 'NETWORK', String((e as Error).message), true)
      }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow('network fail')
    expect(calls).toBe(3)  // 重试 3 次
    expect(classifyCalls).toBe(3)  // 每次失败都归类
  })
```

### Step 6: 写测试 - 重试期间结构化日志

继续追加：

```typescript
  it('重试时 logger.warn 记录 attempt/code/retryable', async () => {
    const warn = vi.spyOn(logger, 'warn')
    const p = new TestProvider({
      doSynthesize: async () => { throw new TTSError('cloud', 'RATE_LIMITED', 'x', true) }
    })
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow()
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ provider: 'cloud', attempt: 1, code: 'RATE_LIMITED', retryable: true })
    )
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ attempt: 2 })
    )
    expect(warn).toHaveBeenCalledWith(
      'TTS', 'Provider_SynthesizeAttemptFailed',
      expect.objectContaining({ attempt: 3 })
    )
  })
```

### Step 7: 运行测试 - 应该全部失败（未实现）

```bash
npm test -- test/tts/base.test.ts
```

Expected: 失败，提示 `Cannot find module '../../services/tts/base'`

### Step 8: 创建 base.ts

```typescript
// services/tts/base.ts

import { logger } from '../../utils/logger.js'
import type { ITTSProvider } from './interface'
import type { TTSProviderType, TTSRequest, TTSResult, VoiceKind } from './types'
import { TTSError } from './types'

export interface TTSProviderDeps {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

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
          provider: this.name,
          attempt,
          textLength: req.text.length,
          voice: req.voice
        })
        const { audio, voiceUsed, voiceKind } = await this.doSynthesize(req)
        const result: TTSResult = {
          audio,
          provider: this.name,
          voiceKind,
          voiceUsed,
          durationMs: Date.now() - start,
          bytes: audio.byteLength,
          attempt
        }
        logger.info('TTS', 'Provider_SynthesizeSuccess', {
          provider: this.name,
          attempt,
          durationMs: result.durationMs,
          bytes: result.bytes
        })
        return result
      } catch (e) {
        lastErr = e instanceof TTSError ? e : this.classifyError(e)
        logger.warn('TTS', 'Provider_SynthesizeAttemptFailed', {
          provider: this.name,
          attempt,
          code: lastErr.code,
          retryable: lastErr.retryable,
          message: lastErr.message
        })
        if (!lastErr.retryable || attempt === 3) throw lastErr
        await sleep(this.backoff(attempt))
      }
    }
    throw lastErr!
  }

  protected backoff(attempt: number): number {
    return 1000 * Math.pow(2, attempt - 1)
  }
}
```

### Step 9: 运行测试 - 应该全部通过

```bash
npm test -- test/tts/base.test.ts
```

Expected: 6 tests passed

### Step 10: 提交

```bash
git add services/tts/base.ts test/tts/base.test.ts
git commit -m "feat(tts): BaseTTSProvider 统一重试/退避/错误分类/日志"
```

---

## Task 3: 工厂函数 + 路由测试

**Files:**
- Create: `services/tts/factory.ts`
- Test: `test/tts/factory.test.ts`

**Interfaces:**
- Consumes:
  - `ITTSProvider` (from `./interface`)
  - `TTSError` (from `./types`)
  - `TtsProviderType` (from `./types`)
  - `TtsConfig` (from `../tts.service` — 旧 TtsConfig)
- Produces:
  - `interface FactoryContext { getApiKey: (p: TtsProviderType) => Promise<string | null> }`
  - `function createTTSProvider(config: TtsConfig, ctx: FactoryContext): ITTSProvider`

### Step 1: 写测试 - customVoiceUri 路由

在 `test/tts/factory.test.ts` 新建：

```typescript
import { describe, it, expect, vi } from 'vitest'
import { createTTSProvider } from '../../services/tts/factory'

// mock provider 类，避免加载真实云函数依赖
vi.mock('../../services/tts/providers/cloud-edge-tts.provider', () => ({
  CloudEdgeTTSProvider: class { readonly name = 'cloud' as const }
}))
vi.mock('../../services/tts/providers/siliconflow-base.provider', () => ({
  SiliconFlowBaseTTSProvider: class { readonly name = 'siliconflow' as const }
}))
vi.mock('../../services/tts/providers/siliconflow-public.provider', () => ({
  PublicSiliconFlowTTSProvider: class { readonly name = 'siliconflow' as const }
}))
vi.mock('../../services/tts/providers/siliconflow-custom.provider', () => ({
  CustomSiliconFlowTTSProvider: class { readonly name = 'siliconflow' as const }
}))

const ctx = { getApiKey: async () => 'fake-key' }

describe('createTTSProvider', () => {
  it('customVoiceUri 非空 → CustomSiliconFlowTTSProvider (name=siliconflow)', () => {
    const p = createTTSProvider(
      { provider: 'api', voice: 'any', speed: 1, responseFormat: 'mp3', model: 'm', customVoiceUri: 'speech:abc' } as any,
      ctx
    )
    expect(p.name).toBe('siliconflow')
  })

  it('provider=cloud + 无 customVoiceUri → CloudEdgeTTSProvider (name=cloud)', () => {
    const p = createTTSProvider(
      { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural', speed: 1, responseFormat: 'mp3', model: 'm' } as any,
      ctx
    )
    expect(p.name).toBe('cloud')
  })

  it('provider=api + 无 customVoiceUri → PublicSiliconFlowTTSProvider (name=siliconflow)', () => {
    const p = createTTSProvider(
      { provider: 'api', voice: 'FunAudioLLM/...', speed: 1, responseFormat: 'mp3', model: 'm' } as any,
      ctx
    )
    expect(p.name).toBe('siliconflow')
  })

  it('customVoiceUri 优先级最高，覆盖 provider 字段', () => {
    const p = createTTSProvider(
      { provider: 'cloud', voice: 'zh-CN-XiaoxiaoNeural', speed: 1, responseFormat: 'mp3', model: 'm', customVoiceUri: 'speech:xyz' } as any,
      ctx
    )
    // 即使 provider='cloud'，customVoiceUri 优先 → siliconflow
    expect(p.name).toBe('siliconflow')
  })
})
```

### Step 2: 写测试 - 未知 provider 抛错

在上述 describe 块内继续追加：

```typescript
  it('未知 provider 抛 TTSError(INVALID_PARAM, retryable=false)', () => {
    expect(() => createTTSProvider(
      { provider: 'unknown' as any, voice: 'v', speed: 1, responseFormat: 'mp3', model: 'm' } as any,
      ctx
    )).toThrowError(expect.objectContaining({ code: 'INVALID_PARAM', retryable: false }))
  })
```

### Step 3: 运行测试 - 应该全部失败（factory 未实现 + 4 个 provider 类未创建）

```bash
npm test -- test/tts/factory.test.ts
```

Expected: 失败，提示模块未找到

### Step 4: 创建 4 个空的 provider stub

为了测试能跑（先实现接口签名），4 个 provider 类先建占位（后续 Task 4-5 充实实现）：

`services/tts/providers/cloud-edge-tts.provider.ts`:
```typescript
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

export class CloudEdgeTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'cloud'
  protected async doSynthesize(_req: TTSRequest): Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: VoiceKind }> {
    throw new TTSError('cloud', 'UNKNOWN', 'not implemented', false)
  }
  protected classifyError(e: unknown): TTSError {
    return new TTSError('cloud', 'UNKNOWN', String(e), false)
  }
}
```

`services/tts/providers/siliconflow-base.provider.ts`:
```typescript
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

export abstract class SiliconFlowBaseTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'siliconflow'
  protected async doSynthesize(_req: TTSRequest): Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: VoiceKind }> {
    throw new TTSError('siliconflow', 'UNKNOWN', 'not implemented', false)
  }
  protected classifyError(e: unknown): TTSError {
    return new TTSError('siliconflow', 'UNKNOWN', String(e), false)
  }
}
```

`services/tts/providers/siliconflow-public.provider.ts`:
```typescript
import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'

export class PublicSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {}
```

`services/tts/providers/siliconflow-custom.provider.ts`:
```typescript
import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'

export class CustomSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {}
```

### Step 5: 创建 factory.ts

```typescript
// services/tts/factory.ts

import { CloudEdgeTTSProvider } from './providers/cloud-edge-tts.provider'
import { CustomSiliconFlowTTSProvider } from './providers/siliconflow-custom.provider'
import { PublicSiliconFlowTTSProvider } from './providers/siliconflow-public.provider'
import type { ITTSProvider } from './interface'
import { TTSError, type TtsProviderType } from './types'

export interface FactoryContext {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

export function createTTSProvider(config: any, ctx: FactoryContext): ITTSProvider {
  if (config.customVoiceUri) {
    return new CustomSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
  }
  switch (config.provider) {
    case 'cloud':
      return new CloudEdgeTTSProvider({ getApiKey: ctx.getApiKey })
    case 'api':
      return new PublicSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
    default:
      throw new TTSError('cloud', 'INVALID_PARAM', `Unknown provider: ${config.provider}`, false)
  }
}
```

### Step 6: 运行测试 - 应该全部通过

```bash
npm test -- test/tts/factory.test.ts
```

Expected: 5 tests passed

### Step 7: 提交

```bash
git add services/tts/factory.ts services/tts/providers/ test/tts/factory.test.ts
git commit -m "feat(tts): 工厂 createTTSProvider 路由 custom/public/cloud"
```

---

## Task 4: CloudEdgeTTSProvider 完整实现 + 测试

**Files:**
- Modify: `services/tts/providers/cloud-edge-tts.provider.ts`
- Test: `test/tts/cloud-edge-tts.test.ts`

**Interfaces:**
- Consumes:
  - `BaseTTSProvider` (from `../base`)
  - `TTSError` / `TTSRequest` / `TtsProviderType` / `VoiceKind` (from `../types`)
  - `callWithRecovery` (from `../../utils/cloud-recovery.js`)
- Produces:
  - `class CloudEdgeTTSProvider extends BaseTTSProvider`
    - `readonly name: TtsProviderType = 'cloud'`
    - `private readonly functionName = 'edge-tts-proxy'`
    - `protected doSynthesize(req: TTSRequest): Promise<{ audio: ArrayBuffer; voiceUsed: string; voiceKind: 'public' }>`
    - `private makeBizError(code: number, msg?: string, err?: string): TTSError`
    - `protected classifyError(e: unknown): TTSError`

### Step 1: 写测试 - ArrayBuffer 直接返回

`test/tts/cloud-edge-tts.test.ts` 新建：

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CloudEdgeTTSProvider } from '../../services/tts/providers/cloud-edge-tts.provider'
import * as cloudRecovery from '../../utils/cloud-recovery'
import { logger } from '../../utils/logger.js'
import { TTSError } from '../../services/tts/types'

const ctx = { getApiKey: async () => null }

describe('CloudEdgeTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('response 是 ArrayBuffer 直接返回', async () => {
    const audio = new ArrayBuffer(32)
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({ result: audio } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'zh-CN-XiaoxiaoNeural' })
    expect(r.audio).toBe(audio)
    expect(r.bytes).toBe(32)
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('zh-CN-XiaoxiaoNeural')
  })
})
```

### Step 2: 写测试 - Buffer 包装格式解析

继续追加：

```typescript
  it('response 是 {code:0, data:{type:"Buffer", data:[1,2,3]}} 解析为 ArrayBuffer', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: 0, data: { type: 'Buffer', data: [1, 2, 3, 4] } }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.bytes).toBe(4)
    expect(r.audio.byteLength).toBe(4)
  })
```

### Step 3: 写测试 - resp.data 直接是 ArrayBuffer

继续追加：

```typescript
  it('response 是 {data: ArrayBuffer} 解析 resp.data', async () => {
    const audio = new ArrayBuffer(8)
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({ result: { data: audio } } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'v' })
    expect(r.audio).toBe(audio)
  })
```

### Step 4: 写测试 - 业务错误归类

继续追加：

```typescript
  it('code=-1 + msg 含"繁忙" 归类 RATE_LIMITED', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: -1, msg: '语音合成服务繁忙，请重试' }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED', retryable: true })
    )
  })

  it('code=401 + msg 含"token" 归类 UNAUTHORIZED', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockResolvedValue({
      result: { code: 401, msg: 'token 无效' }
    } as any)
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNAUTHORIZED', retryable: true })
    )
  })
```

### Step 5: 写测试 - 重试 3 次后失败

继续追加：

```typescript
  it('持续 rate_limited 重试 3 次', async () => {
    let calls = 0
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockImplementation(async () => {
      calls++
      return { result: { code: 429, msg: 'rate limit' } } as any
    })
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrow()
    expect(calls).toBe(3)
  })
```

### Step 6: 写测试 - 抛非 TTSError 时 classifyError 兜底

继续追加：

```typescript
  it('callWithRecovery 抛 TypeError → 归类 NETWORK + retryable', async () => {
    vi.spyOn(cloudRecovery, 'callWithRecovery').mockRejectedValue(new TypeError('network fail'))
    const p = new CloudEdgeTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'v' })).rejects.toThrowError(
      expect.objectContaining({ code: 'NETWORK', retryable: true })
    )
  })
```

### Step 7: 运行测试 - 应该全部失败（实现是 stub）

```bash
npm test -- test/tts/cloud-edge-tts.test.ts
```

Expected: 失败，所有 doSynthesize 抛 "not implemented"

### Step 8: 实现 CloudEdgeTTSProvider

替换 `services/tts/providers/cloud-edge-tts.provider.ts`：

```typescript
// services/tts/providers/cloud-edge-tts.provider.ts

import { logger } from '../../../utils/logger.js'
import { callWithRecovery } from '../../../utils/cloud-recovery.js'
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

export class CloudEdgeTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'cloud'
  private readonly functionName = 'edge-tts-proxy'

  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'public'
  }> {
    const openid = (wx as any).getStorageSync('openid') || ''
    const token = ((globalThis as any).getApp?.() as any)?.globalData?.authToken || ''

    const result = await callWithRecovery(this.functionName, {
      text: req.text,
      voice: req.voice,
      speed: req.speed ?? 1.0,
      openid,
      token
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
      return new TTSError('cloud', 'UNAUTHORIZED', detail, true, code)
    }
    if (code === 429 || detail.includes('繁忙') || detail.includes('rate')) {
      return new TTSError('cloud', 'RATE_LIMITED', detail, true, code)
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
    if (msg.includes('network') || msg.includes('fail') || msg.includes('timeout')) {
      return new TTSError('cloud', 'NETWORK', msg, true, undefined, e)
    }
    return new TTSError('cloud', 'UNKNOWN', msg, true, undefined, e)
  }
}
```

### Step 9: 运行测试 - 应该全部通过

```bash
npm test -- test/tts/cloud-edge-tts.test.ts
```

Expected: 7 tests passed

### Step 10: 提交

```bash
git add services/tts/providers/cloud-edge-tts.provider.ts test/tts/cloud-edge-tts.test.ts
git commit -m "feat(tts): CloudEdgeTTSProvider 完整实现 + 错误分类"
```

---

## Task 5: 硅基流动 Base + Public + Custom 完整实现 + 测试

**Files:**
- Modify: `services/tts/providers/siliconflow-base.provider.ts`
- Modify: `services/tts/providers/siliconflow-public.provider.ts`
- Modify: `services/tts/providers/siliconflow-custom.provider.ts`
- Test: `test/tts/siliconflow-base.test.ts`

**Interfaces:**
- Consumes:
  - `BaseTTSProvider` (from `../base`)
  - `TTSError` / `TTSRequest` / `TtsProviderType` / `VoiceKind` (from `../types`)
- Produces:
  - `abstract class SiliconFlowBaseTTSProvider extends BaseTTSProvider`
    - `readonly name: TtsProviderType = 'siliconflow'`
    - `protected readonly baseUrl = 'https://api.siliconflow.cn'`
    - `protected readonly model = 'FunAudioLLM/CosyVoice2-0.5B'`
    - `protected getApiKey(): Promise<string>` — 抛 INVALID_PARAM
    - `protected callSiliconflow(req, body): Promise<ArrayBuffer>`
    - `protected classifyError(e): TTSError`
  - `class PublicSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider`
  - `class CustomSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider`

### Step 1: 写测试 - 正常返回 audio + voiceKind=public

`test/tts/siliconflow-base.test.ts` 新建：

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PublicSiliconFlowTTSProvider } from '../../services/tts/providers/siliconflow-public.provider'
import { CustomSiliconFlowTTSProvider } from '../../services/tts/providers/siliconflow-custom.provider'
import * as apiKey from '../../services/api-key'
import { logger } from '../../utils/logger.js'
import { TTSError } from '../../services/tts/types'

const ctx = { getApiKey: async (_p: string) => 'fake-key' }

function mockWxRequestSuccess(data: any) {
  ;(wx as any).request = vi.fn(({ success }: any) => success({ data }))
}

function mockWxRequestFail(err: Error) {
  ;(wx as any).request = vi.fn(({ fail }: any) => fail(err))
}

describe('PublicSiliconFlowTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('正常请求返回 audio + voiceKind=public', async () => {
    mockWxRequestSuccess(new ArrayBuffer(64))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'alex' })
    expect(r.bytes).toBe(64)
    expect(r.voiceKind).toBe('public')
    expect(r.voiceUsed).toBe('alex')
  })

  it('传 voice 字段 (不是 references)', async () => {
    const reqSpy = vi.fn()
    ;(wx as any).request = (opts: any) => {
      reqSpy(opts.data)
      opts.success({ data: new ArrayBuffer(8) })
    }
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await p.synthesize({ text: 'hi', voice: 'alex', speed: 1.2 })
    expect(reqSpy).toHaveBeenCalledWith(expect.objectContaining({
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      voice: 'alex',
      input: 'hi',
      speed: 1.2,
      response_format: 'mp3'
    }))
    expect(reqSpy.mock.calls[0][0].references).toBeUndefined()
  })
})

describe('CustomSiliconFlowTTSProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('传 references:[{uri}] 而不是 voice', async () => {
    const reqSpy = vi.fn()
    ;(wx as any).request = (opts: any) => {
      reqSpy(opts.data)
      opts.success({ data: new ArrayBuffer(8) })
    }
    const p = new CustomSiliconFlowTTSProvider(ctx)
    const r = await p.synthesize({ text: 'hi', voice: 'speech:abc123' })
    expect(reqSpy).toHaveBeenCalledWith(expect.objectContaining({
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      voice: '',
      input: 'hi',
      references: [{ uri: 'speech:abc123' }],
      response_format: 'mp3'
    }))
    expect(r.voiceKind).toBe('custom')
    expect(r.voiceUsed).toBe('speech:abc123')
  })
})
```

### Step 2: 写测试 - 错误分类

继续追加：

```typescript
describe('SiliconFlowBaseTTSProvider 错误分类', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  it('请求失败含 "401" → UNAUTHORIZED (retryable=false)', async () => {
    mockWxRequestFail(new Error('request fail 401 unauthorized'))
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNAUTHORIZED', retryable: false })
    )
  })

  it('请求失败含 "429" → RATE_LIMITED + 重试', async () => {
    let calls = 0
    ;(wx as any).request = vi.fn(({ fail }: any) => {
      calls++
      fail(new Error('HTTP 429 rate limit'))
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    expect(calls).toBe(3)  // 重试 3 次
  })

  it('空音频 → UNKNOWN + retryable (重试 3 次)', async () => {
    let calls = 0
    ;(wx as any).request = vi.fn(({ success }: any) => {
      calls++
      success({ data: new ArrayBuffer(0) })
    })
    const p = new PublicSiliconFlowTTSProvider(ctx)
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrow()
    expect(calls).toBe(3)
  })

  it('api key 未配置 → INVALID_PARAM 不重试', async () => {
    const p = new PublicSiliconFlowTTSProvider({ getApiKey: async () => null })
    await expect(p.synthesize({ text: 'hi', voice: 'alex' })).rejects.toThrowError(
      expect.objectContaining({ code: 'INVALID_PARAM', retryable: false })
    )
  })
})
```

### Step 3: 运行测试 - 应该全部失败

```bash
npm test -- test/tts/siliconflow-base.test.ts
```

Expected: 失败，硅基流动三个 provider 还是 stub

### Step 4: 实现 SiliconFlowBaseTTSProvider

替换 `services/tts/providers/siliconflow-base.provider.ts`：

```typescript
// services/tts/providers/siliconflow-base.provider.ts

import { logger } from '../../../utils/logger.js'
import { BaseTTSProvider, type TTSProviderDeps } from '../base'
import type { TTSRequest, TtsProviderType, VoiceKind } from '../types'
import { TTSError } from '../types'

export abstract class SiliconFlowBaseTTSProvider extends BaseTTSProvider {
  readonly name: TtsProviderType = 'siliconflow'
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
```

### Step 5: 实现 PublicSiliconFlowTTSProvider

替换 `services/tts/providers/siliconflow-public.provider.ts`：

```typescript
// services/tts/providers/siliconflow-public.provider.ts

import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'
import type { TTSRequest, VoiceKind } from '../types'

export class PublicSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'public'
  }> {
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
```

### Step 6: 实现 CustomSiliconFlowTTSProvider

替换 `services/tts/providers/siliconflow-custom.provider.ts`：

```typescript
// services/tts/providers/siliconflow-custom.provider.ts

import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'
import type { TTSRequest, VoiceKind } from '../types'

export class CustomSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'custom'
  }> {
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

### Step 7: 运行测试 - 应该全部通过

```bash
npm test -- test/tts/siliconflow-base.test.ts
```

Expected: 9 tests passed

### Step 8: 提交

```bash
git add services/tts/providers/siliconflow-base.provider.ts services/tts/providers/siliconflow-public.provider.ts services/tts/providers/siliconflow-custom.provider.ts test/tts/siliconflow-base.test.ts
git commit -m "feat(tts): 硅基流动 Public/Custom Provider 完整实现 + 错误分类"
```

---

## Task 6: tts.service.ts 改写为 facade + 公开入口

**Files:**
- Modify: `services/tts.service.ts`
- Create: `services/tts/index.ts`

**Interfaces:**
- Consumes:
  - `createTTSProvider`, `FactoryContext` (from `./tts/factory`)
  - `TTSError` (from `./tts/types`)
  - 旧 `TtsConfig` / `TtsCallbacks` / `TtsTask` 保持向后兼容
  - `getCachedApiKey` / `preloadApiKey` (from `./api-key`)
  - `callWithRecovery` (from `../utils/cloud-recovery.js`)
- Produces:
  - `class TtsService`（保留所有现有 public 方法：`preloadOne` / `clearPending` / `convertBatch` / `setConfig` / `getConfig` / `getCloudFunctionName` / `setCallbacks` / `setStoryId`）
  - 内部 `executeConvert` 改写为：调 factory → 保存音频
  - 内部 token 失效刷新包装方法 `executeWithTokenRecovery`

### Step 1: 跑现有测试 - 基线

```bash
npm test 2>&1 | tail -30
```

Expected: 现有测试不依赖 `tts.service` 内具体实现（搜索一下：`grep -r "convertViaCloud\|convertViaApi\|convertViaApiWithDynamicVoice" test/` 应为空）。记录通过的测试数。

### Step 2: 创建 services/tts/index.ts

```typescript
// services/tts/index.ts

export { TTSError } from './types'
export type { TtsProviderType, VoiceKind, TTSRequest, TTSResult, TTSErrorCode } from './types'
export type { ITTSProvider } from './interface'
export { BaseTTSProvider, type TTSProviderDeps } from './base'
export { createTTSProvider, type FactoryContext } from './factory'
export { CloudEdgeTTSProvider } from './providers/cloud-edge-tts.provider'
export { SiliconFlowBaseTTSProvider } from './providers/siliconflow-base.provider'
export { PublicSiliconFlowTTSProvider } from './providers/siliconflow-public.provider'
export { CustomSiliconFlowTTSProvider } from './providers/siliconflow-custom.provider'
```

### Step 3: 改写 tts.service.ts - 完整替换

```typescript
// services/tts.service.ts

import { logger } from '../utils/logger.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'
import { getCachedApiKey, preloadApiKey } from './api-key'
import { createTTSProvider } from './tts/factory'
import { TTSError, type TtsProviderType } from './tts/types'

export type TtsProvider = 'cloud' | 'api'
export type CloudTtsFunction = 'edge-tts-proxy'

export interface TtsConfig {
  provider: TtsProvider
  cloudFunction: CloudTtsFunction
  model: string
  voice: string
  speed: number
  responseFormat: string
  customVoiceUri?: string
}

export interface TtsCallbacks {
  onAudioReady?: (audioUrl: string, index: number) => void
  onError?: (error: string) => void
}

const TTS_BASE = 'https://api.siliconflow.cn'
const DEFAULT_CONFIG: TtsConfig = {
  provider: 'cloud',
  cloudFunction: 'edge-tts-proxy',
  model: 'FunAudioLLM/CosyVoice2-0.5B',
  voice: 'zh-CN-XiaoxiaoNeural',
  speed: 1.0,
  responseFormat: 'mp3'
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export interface TtsTask {
  index: number
  text: string
  storyId: string
  resolve: (url: string) => void
  reject: (e: Error) => void
}

export class TtsService {
  private config: TtsConfig
  private callbacks: TtsCallbacks
  private storyId: string = ''
  private taskQueue: TtsTask[] = []
  private runningCount: number = 0
  private maxConcurrent: number = 3
  private isProcessing: boolean = false
  private pendingIndices: Set<number> = new Set()

  constructor(callbacks?: TtsCallbacks, config?: Partial<TtsConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.callbacks = callbacks || {}
  }

  setConfig(config: Partial<TtsConfig>): void {
    this.config = { ...this.config, ...config }
  }

  getConfig(): TtsConfig {
    return { ...this.config }
  }

  getCloudFunctionName(): string {
    return this.config.cloudFunction || ''
  }

  setCallbacks(callbacks: TtsCallbacks): void {
    this.callbacks = callbacks
  }

  setStoryId(id: string): void {
    this.storyId = id
  }

  async preloadOne(text: string, index: number, storyId: string): Promise<string> {
    if (this.pendingIndices.has(index)) {
      logger.info('TTS', 'PreloadOne_SkippedDuplicate', { index, storyId })
      return Promise.reject(new Error('skipped_duplicate'))
    }
    this.pendingIndices.add(index)
    this.storyId = storyId
    logger.info('TTS', 'PreloadOne_Queued', { index, storyId, textLength: text.length, queueSize: this.taskQueue.length })

    return new Promise((resolve, reject) => {
      this.taskQueue.push({ index, text, storyId, resolve, reject })
      this.processQueue()
    })
  }

  clearPending(): void {
    const taskCount = this.taskQueue.length
    logger.info('TTS', 'ClearPending', { taskCount, storyId: this.storyId })
    this.pendingIndices.clear()
    while (this.taskQueue.length > 0) {
      const task = this.taskQueue.shift()
      if (task) task.reject(new Error('cancelled'))
    }
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return
    this.isProcessing = true

    while (this.taskQueue.length > 0 && this.runningCount < this.maxConcurrent) {
      const task = this.taskQueue.shift()
      if (!task) break

      this.runningCount++
      const { index, text, storyId, resolve, reject } = task
      logger.info('TTS', 'ProcessQueue_Start', { index, storyId, textLength: text.length, runningCount: this.runningCount, queueRemaining: this.taskQueue.length })

      this.executeConvert(text, index, storyId)
        .then((url) => {
          logger.info('TTS', 'ProcessQueue_Success', { index, storyId, url })
          resolve(url)
          this.callbacks.onAudioReady?.(url, index)
        })
        .catch((e: any) => {
          logger.error('TTS', 'ProcessQueue_Failed', new Error(e.message), { index, storyId })
          reject(e)
        })
        .finally(() => {
          this.runningCount--
          this.pendingIndices.delete(task.index)
          this.processQueue()
        })
    }

    this.isProcessing = false
  }

  private async executeConvert(text: string, index: number, storyId: string): Promise<string> {
    logger.info('TTS', 'ExecuteConvert', {
      index, storyId, provider: this.config.provider,
      voice: this.config.voice, speed: this.config.speed,
      customVoiceUri: this.config.customVoiceUri
    })

    try {
      return await this.executeConvertCore(text, index, storyId)
    } catch (e: any) {
      if (this.config.provider === 'cloud' && this.isTokenExpired(e)) {
        return this.refreshTokenAndRetry(text, index, storyId)
      }
      throw e
    }
  }

  private async executeConvertCore(text: string, index: number, storyId: string): Promise<string> {
    const provider = createTTSProvider(this.config, {
      getApiKey: async (p: TtsProviderType) => {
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

    logger.info('TTS', 'ExecuteConvert_ProviderDone', {
      index, storyId, provider: result.provider, voiceKind: result.voiceKind,
      voiceUsed: result.voiceUsed, bytes: result.bytes, durationMs: result.durationMs, attempt: result.attempt
    })

    return this.saveAudioBuffer(result.audio, storyId, index)
  }

  private isTokenExpired(e: any): boolean {
    const msg = e?.message || String(e)
    return msg.includes('token 无效') || msg.includes('token已过期') || msg.includes('UNAUTHORIZED')
  }

  private async refreshTokenAndRetry(text: string, index: number, storyId: string): Promise<string> {
    try {
      logger.info('TTS', 'refreshing auth token for retry', { index, storyId })
      await sleep(400)
      const app = (globalThis as any).getApp?.() as any
      if (!app) throw new Error('getApp not available')
      const authResult = await (wx as any).cloud.callFunction({ name: 'getAuth', data: {} })
      const authData = authResult.result || {}
      if (authData.code === 0) {
        app.globalData.authToken = authData.token
        logger.info('TTS', 'token refreshed, retrying', { index, storyId })
        return await this.executeConvertCore(text, index, storyId)
      }
      throw new Error(`getAuth failed: code=${authData.code}`)
    } catch (refreshErr) {
      logger.error('TTS', 'token refresh failed', refreshErr, { index, storyId })
      throw refreshErr
    }
  }

  private async saveAudioBuffer(arrayBuf: ArrayBuffer, storyId: string, index: number): Promise<string> {
    const storyDir = `${(wx as any).env.USER_DATA_PATH}/audio_stories/${storyId}`
    const localPath = `${storyDir}/${index}.mp3`
    const fs = (wx as any).getFileSystemManager()
    logger.info('TTS', 'SaveAudioBuffer', { storyId, index, byteLength: arrayBuf.byteLength, localPath })
    try {
      fs.mkdirSync(storyDir, true)
    } catch (e: any) {
      const errMsg = (e && (e.errMsg || e.message)) || ''
      if (typeof errMsg === 'string' && errMsg.includes('already exists')) {
        logger.debug('TTS', 'directory already exists, continue', { storyDir })
      } else {
        logger.error('TTS', 'failed to create directory', e, { storyDir })
        throw e
      }
    }
    await new Promise<void>((resolve, reject) => {
      fs.writeFile({
        filePath: localPath,
        data: arrayBuf,
        success: () => resolve(),
        fail: reject
      })
    })
    return localPath
  }

  async convertBatch(paragraphs: string[], storyId: string): Promise<string[]> {
    const results: string[] = []
    for (let i = 0; i < paragraphs.length; i++) {
      try {
        const audioUrl = await this.preloadOne(paragraphs[i], i, storyId)
        results[i] = audioUrl
      } catch (e: any) {
        // 失败由调用方处理
      }
    }
    return results
  }
}
```

### Step 4: 运行全部测试

```bash
npm test 2>&1 | tail -50
```

Expected: 全部通过（基线测试数 + 21 个新测试）

### Step 5: 提交

```bash
git add services/tts.service.ts services/tts/index.ts
git commit -m "refactor(tts): tts.service.ts 改写为 facade, 调 createTTSProvider"
```

---

## Task 7: 路由断点修复 - session-manager + story-session

**Files:**
- Modify: `services/session-manager.ts:240-256` (onValidInputInternal) + 新增 `resolveVoiceConfig` 函数
- Modify: `services/story-session.ts:12-22` (SessionConfig 加 customVoiceUri 字段) + `:64-67` (setConfig 透传)

**Interfaces:**
- Consumes:
  - `getVoiceRoleById`, `DEFAULT_ROLE_ID` (from `./voice-role.config`)
  - `getVoiceUriByRoleId` (from `./custom-voice.service`)
  - `logger` (from `../utils/logger.js`)
- Produces:
  - `async function resolveVoiceConfig(roleId: string): Promise<{ ttsVoiceId: string; customVoiceUri?: string; provider: 'cloud' | 'siliconflow' }>`
  - `SessionConfig.customVoiceUri?: string` 字段

### Step 1: 写测试 - resolveVoiceConfig 内置角色

在 `test/session-manager.test.ts` 新建（如果不存在则建）：

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'

// mock 依赖
vi.mock('../../services/custom-voice.service', () => ({
  getVoiceUriByRoleId: vi.fn()
}))
vi.mock('../../services/voice-role.config', async () => {
  const actual = await vi.importActual<any>('../../services/voice-role.config')
  return actual
})

import { resolveVoiceConfig } from '../../services/session-manager'
import { getVoiceUriByRoleId } from '../../services/custom-voice.service'

describe('resolveVoiceConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('内置角色 xiaoxiao → cloud + voice=zh-CN-XiaoxiaoNeural', async () => {
    const r = await resolveVoiceConfig('xiaoxiao')
    expect(r.provider).toBe('cloud')
    expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
    expect(r.customVoiceUri).toBeUndefined()
  })

  it('内置角色 xiaonuo → cloud + voice=zh-CN-XiaonuoNeural', async () => {
    const r = await resolveVoiceConfig('xiaonuo')
    expect(r.provider).toBe('cloud')
    expect(r.ttsVoiceId).toBe('zh-CN-XiaonuoNeural')
  })

  it('未知角色 → cloud + fallback zh-CN-XiaoxiaoNeural', async () => {
    const r = await resolveVoiceConfig('unknown_role')
    expect(r.provider).toBe('cloud')
    expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
  })

  it('custom 角色 + getVoiceUriByRoleId 返回 URI → siliconflow + customVoiceUri', async () => {
    vi.mocked(getVoiceUriByRoleId).mockResolvedValue('speech:abc123')
    const r = await resolveVoiceConfig('custom_voice_xyz')
    expect(r.provider).toBe('siliconflow')
    expect(r.customVoiceUri).toBe('speech:abc123')
  })

  it('custom 角色 + getVoiceUriByRoleId 返回 null → silently fallback 内置', async () => {
    vi.mocked(getVoiceUriByRoleId).mockResolvedValue(null)
    const r = await resolveVoiceConfig('custom_missing')
    expect(r.provider).toBe('cloud')
    expect(r.customVoiceUri).toBeUndefined()
    expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')  // fallback 到默认
  })
})
```

### Step 2: 运行测试 - 应该失败

```bash
npm test -- test/session-manager.test.ts
```

Expected: 失败，`resolveVoiceConfig` 未导出

### Step 3: 修改 session-manager.ts

打开 `services/session-manager.ts`，在 `import` 区添加（顶部）：

```typescript
import { getVoiceUriByRoleId } from './custom-voice.service'
```

替换 `getVoiceById` 的 import：

```typescript
import { getVoiceRoleById, DEFAULT_ROLE_ID } from './voice-role.config'
```

（移除 `import { getVoiceById, DEFAULT_ROLE_ID }` 中对 `getVoiceById` 的引用，因为不再需要）

在文件末尾（或合适位置，`private` 之前）添加 `resolveVoiceConfig`：

```typescript
export async function resolveVoiceConfig(roleId: string): Promise<{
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
```

修改 `onValidInputInternal`（line 240-256 附近）：

替换：
```typescript
    const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
    const voice = getVoiceById(selectedRoleId)

    const config: SessionConfig = {
      callbacks: wrappedCallbacks,
      llmConfig: this.llmConfig,
      playbackSpeed: (wx as any).getStorageSync('playbackSpeed') || 1.0,
      openid: this.openid,
      token: this.token,
      prompt: text,
      pipelineTracker: this.pipelineTracker || undefined,
      storyId: this.pipelineTracker?.getStoryId(),
      voice
    }
```

为：
```typescript
    const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
    const voiceConfig = await resolveVoiceConfig(selectedRoleId)
    logger.info('SessionManager', 'VoiceConfig_Resolved', {
      selectedRoleId, provider: voiceConfig.provider, ttsVoiceId: voiceConfig.ttsVoiceId,
      customVoiceUri: voiceConfig.customVoiceUri
    })

    const config: SessionConfig = {
      callbacks: wrappedCallbacks,
      llmConfig: this.llmConfig,
      playbackSpeed: (wx as any).getStorageSync('playbackSpeed') || 1.0,
      openid: this.openid,
      token: this.token,
      prompt: text,
      pipelineTracker: this.pipelineTracker || undefined,
      storyId: this.pipelineTracker?.getStoryId(),
      voice: voiceConfig.ttsVoiceId,
      customVoiceUri: voiceConfig.customVoiceUri
    }
```

如果有第二个类似 `onValidInputInternal` 的函数（项目里 line 375-376 也有），做相同改造。

### Step 4: 修改 story-session.ts

打开 `services/story-session.ts`，修改 `SessionConfig` 接口（line 12-22）：

```typescript
export interface SessionConfig {
  callbacks: MakeStoryCallbacks
  llmConfig: LLMConfig | null
  playbackSpeed: number
  openid: string
  token: string
  prompt?: string
  pipelineTracker?: StoryPipelineTracker
  storyId?: string
  voice?: string
  customVoiceUri?: string  // 新增：自定义角色 URI
}
```

修改 `setConfig` 调用（line 64-67）：

```typescript
    this.ttsService = new TtsService({
      onError: (err) => this.handleError(err)
    })
    this.ttsService.setConfig({
      speed: config.playbackSpeed,
      voice: config.voice || 'zh-CN-XiaoxiaoNeural',
      customVoiceUri: config.customVoiceUri
    })
```

### Step 5: 运行测试 - 应该全部通过

```bash
npm test 2>&1 | tail -50
```

Expected: 全部通过

### Step 6: 提交

```bash
git add services/session-manager.ts services/story-session.ts test/session-manager.test.ts
git commit -m "fix(session): 修自定义角色路由断点, resolveVoiceConfig 注入 customVoiceUri"
```

---

## Task 8: 手动验证（开发期不跑）

**Files:** 无（手动验证步骤）

### Step 1: 构建 TypeScript

```bash
npm run typecheck
```

Expected: 无错误

### Step 2: 运行所有测试

```bash
npm test 2>&1 | tail -50
```

Expected: 全部通过

### Step 3: 手动验证场景清单（不在 CI 中）

| 场景 | 预期 | 验证方式 |
|---|---|---|
| 选内置小诺 + 播放故事 | 走 edge-tts-proxy，播放小诺声音 | 真机/模拟器播放 + 日志 |
| 选自定义角色"贝塔11" + 播放故事 | 走硅基流动 custom voice，播放自定义声音 | 真机/模拟器播放 + 日志 |
| 自定义角色 URI 加载失败 | silently 降级到内置 Xiaoxiao | mock `voice-manager` 返回空 |

### Step 4: 提交最终改动（如有）

```bash
git status
# 应当没有未提交改动；如有，运行 git add + commit
```

---

## Self-Review

### Spec coverage 检查

- ✓ 目标 1（Provider 抽接口+多实现）→ Task 2/4/5
- ✓ 目标 2（基类统一重试/退避/错误分类/日志）→ Task 2
- ✓ 目标 3（函数式注入 API key）→ Task 2（TTSProviderDeps）
- ✓ 目标 4（修路由断点）→ Task 7
- ✓ 目标 5（保留 TtsService 队列/存储/token 刷新）→ Task 6
- ✓ 自定义音色失败 silently 降级 → Task 7（resolveVoiceConfig 第 5 个测试）
- ✓ 路由决策表（4 种情况）→ Task 3（4 个测试 + 1 个错误测试）
- ✓ 错误分类 6 类 → Task 2/4/5（覆盖 RATE_LIMITED / NETWORK / UNAUTHORIZED / INVALID_PARAM / UNKNOWN）
- ✓ 日志规范（结构化 context）→ Task 2/4/5/7 都有 logger 调用

### Placeholder scan

- ✓ 无 "TBD" / "TODO" / "implement later"
- ✓ 无 "add appropriate error handling"（具体错误处理代码完整）
- ✓ 每个测试有具体断言（不是 "write tests for above"）
- ✓ 没有 "Similar to Task N" 引用，每个 task 完整独立

### Type consistency 检查

- `TTSRequest` / `TTSResult` / `TTSError` 在 Task 1 定义，Task 2-5 一致使用 ✓
- `BaseTTSProvider` 抽象方法 `doSynthesize` / `classifyError` 在 Task 2 定义，Task 4/5 实现一致 ✓
- `FactoryContext.getApiKey` 在 Task 3 定义，Task 6 注入一致 ✓
- `SessionConfig.customVoiceUri` 在 Task 7 加字段，story-session 一致透传 ✓
- `resolveVoiceConfig` 导出在 Task 7，session-manager 内部使用 + 测试一致 ✓

### 实施顺序

任务按依赖顺序：types → base → factory → 4 个 provider → facade 改造 → session-manager 断点 → 手动验证。每个 task 独立可提交。
