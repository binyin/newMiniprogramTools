# 云函数测试覆盖率分析（2026-06-20）

## 1. 现状概览

### 1.1 文件统计

| 分类 | 数量 | 状态 |
|---|:---:|---|
| A1 前端单测 | 10 | ✅ 全部走 vitest |
| A2 云函数单测 | 13 | ⚠️ 10/13 失败（mock 错误） |
| B1 真实模拟器 e2e | 8 | ✅ 文件头已加编号 |
| B2 TCB CLI | 5 | ✅ 文件头已加编号 |
| 基础设施 | 4 | wx-mock.ts, setup.ts, wx-auto.sh, AGENTS.md |
| **合计** | **40** | 19 个过期文件已清理（2026-06-20） |

### 1.2 `npm test` 运行结果

```
Test Files: 14 failed | 9 passed (23)
Tests:      64 failed | 197 passed (261)
Duration:   9.88s
```

**问题**：CI 阻断。提交前 pre-commit hook 必跑 `npm test`，当前为红。

## 2. 失败根因分析

### 2.1 核心 bug：mock 模式错误

云函数源码用 CommonJS 引入 `wx-server-sdk`：

```js
// cloudfunctions/baidu-asr-key/index.js:1
const cloud = require('wx-server-sdk')
```

但 10 个 A2 测试文件用了**错误的 mock 模式**：

```ts
// ❌ 错误模式（10 个文件）
import cloud from 'wx-server-sdk'             // 测试模块的引用
import * as mod from '../../cloudfunctions/.../index.js'

beforeEach(() => {
  cloud.database = vi.fn(() => mockDb)         // 修改的是测试模块的 cloud
})
```

云函数 `require('wx-server-sdk')` 走的是 CommonJS require 缓存，**与测试模块的 `import` 是两个不同的对象引用**。vitest 默认只拦截 `import`，对 `require` 不生效。

**结果**：测试里 `mockCollection.get.mockResolvedValue(...)` 设置的桩，根本没传进云函数。云函数里 `db.collection('xxx').get()` 拿到的是真实 `wx-server-sdk`（如果没有装会 `undefined`），调用 `.get()` 时要么 `Cannot read properties of undefined` 要么拿到真实空数据。

**正确模式**（参考 `test/voice-manager/index.test.ts:35`）：

```ts
// ✅ 正确模式
vi.mock('wx-server-sdk', () => ({ default: mockCloud }))

import cloud from 'wx-server-sdk'
import * as mod from '../../cloudfunctions/.../index.js'
```

`vi.mock` 在 vitest 启动时拦截模块解析，让 `require('wx-server-sdk')` 拿到工厂返回的对象。

### 2.2 失败文件清单

| 文件 | 错误类型 | it() 总数 | 失败 it() |
|---|---|---:|---:|
| `baidu-asr-key/index.test.ts` | mock 失效 | 7 | 3 |
| `checkMembership/index.test.ts` | mock 失效 | 8 | 6 |
| `consumeQuota/index.test.ts` | mock 失效 | 5 | 4 |
| `edge-tts-proxy/index.test.ts` | mock 失效 | 12 | 12 |
| `edge-tts-proxy/rate-limit.test.ts` | mock 失效 | 24 | 18 |
| `get-api-key/index.test.ts` | mock 失效 | 8 | 7 |
| `getAuth/index.test.ts` | mock 失效 | 5 | 4 |
| `getConfig/index.test.ts` | mock 失效 | 6 | 4 |
| `getOpenid/index.test.ts` | mock 失效 | 4 | 2 |
| `redeemCode/index.test.ts` | mock 失效 | 6 | 4 |
| `uploadLog/index.test.ts` | mock 失效 | 9 | 3 |
| `makestory-short-prompt.test.ts` | 待诊断 | 15 | 2 |
| `startup-logs.test.ts` | 待诊断 | 13 | 1 |
| `logger-user-action.test.ts` | 待诊断 | 43 | 1 |
| `voice-manager/index.test.ts` | 正常 | 19 | 0 ✅ |

**总计**：64 个失败 it()，其中 **57 个** 已确诊为 mock 模式错误，**3 个** A1 失败需进一步诊断。

## 3. 各云函数测试覆盖现状

### 3.1 12 个云函数的覆盖深度

| 云函数 | it() | 覆盖维度 | 缺失覆盖 |
|---|---:|---|---|
| `baidu-asr-key` | 7 | 限流/参数/token/凭证/加密/错误 | openid 为空/字符串越界 |
| `checkMembership` | 8 | 限流/参数/新用户/老用户/会员过期/额度耗尽/DB 错误 | 并发读、TTL 边缘 |
| `consumeQuota` | 5 | 限流/参数/新用户/老用户/会员/DB 错误 | 额度刚好为 0 的边界 |
| `edge-tts-proxy` | 12 | 预热/参数/限流/鉴权/TTS/错误 | 音色切换、长文本分片 |
| `edge-tts-proxy/rate-limit` | 24 | 7 函数默认限流配置/openid+ip/缓存/DB | 跨函数共享计数 |
| `get-api-key` | 8 | 限流/参数/token/provider/加密/错误 | 密钥轮换、缓存 |
| `getAuth` | 5 | 参数/token生成/存储/TTL/错误 | 并发 token 冲突 |
| `getConfig` | 6 | 单 key/多 key/全量/写入/错误 | 写冲突、并发读 |
| `getOpenid` | 4 | 限流/OPENID/FROM_OPENID/错误 | 上下文注入边界 |
| `migrate-membership` | 10 | 参数/检查状态/迁移批次/兼容性 | 10万级迁移性能 |
| `redeemCode` | 6 | 限流/参数/校验/状态/重兑换/错误 | 并发兑换、IP 封禁恢复 |
| `uploadLog` | 9 | 限流/token/验证/有效/无token/批写/错误 | 大批量上传 |
| `voice-manager` | 19 | 参数/token/配额/上传/列表/删除/边缘 | 上传后立即克隆、声音相似度 |

### 3.2 缺失的关键覆盖

| 缺口 | 风险 | 建议 |
|---|---|---|
| TTS 目录并发 (c42e89a) 无回归 | 高 | 在 edge-tts-proxy 单测加并发场景 |
| 状态机转换序列（无 A 类单测） | 中 | 合并到 session-manager.test.ts 或新建 |
| LLM IGNORE 路径 | 中 | 在 llm.stream.test.ts 加分支 |
| LLM 流式生成无 A1 单测 | 高 | 新建 test/llm.stream.test.ts（参考 voice-manager 模式） |

## 4. 修复方案

### 4.1 P0：修复 10 个 mock 失效的 A2 测试（必须）

**目标**：`npm test` 全绿，CI 可跑。

**步骤**：
1. 选定一个参考：`test/voice-manager/index.test.ts:35-47`（已经是 `vi.mock` 正确模式）
2. 对 10 个失败文件：
   - 删除 `import cloud from 'wx-server-sdk'` 顶部默认导入
   - 改为 `vi.hoisted` + `vi.mock` 工厂
   - 把 `cloud.database = ...` 等 mock 改在 `vi.mock` 工厂里
3. 验证：`npx vitest run test/baidu-asr-key/index.test.ts` 全绿

**预计改动量**：每个文件 30-50 行，10 个文件约 300-500 行。

### 4.2 P1：诊断 3 个 A1 失败

`makestory-short-prompt` / `startup-logs` / `logger-user-action` 失败原因待查：

```bash
npx vitest run test/makestory-short-prompt.test.ts 2>&1 | tail -30
npx vitest run test/startup-logs.test.ts 2>&1 | tail -30
npx vitest run test/logger-user-action.test.ts 2>&1 | tail -30
```

### 4.3 P2：补强覆盖

1. **新建 `test/llm.stream.test.ts`**：从 LLM 服务源码重写，覆盖流式分段、IGNORE 路径、错误降级
2. **新建 `test/tts.directory.test.ts`**：覆盖 c42e89a 修复的目录并发场景
3. **扩展 `test/session-manager.test.ts`**：覆盖状态机全转换（Idle→Generating→Playing→Paused→Complete/Error）

## 5. 设计原则（已确认）

### 5.1 100% 覆盖率定义

- **不是行覆盖率**（`istanbul` 那种 80%）
- **是分支 + 状态机覆盖率**：
  - 每个 if/else 分支被走到
  - 每个状态机转换被覆盖
  - 每个错误处理路径被触发

### 5.2 测试与代码同步

- 测试是手段，**不是目的**
- 核心：代码逻辑 100% 被测试执行
- 新加分支 = 新加 it()
- 改状态机 = 加状态转换测试

### 5.3 无污染 + 纯逻辑隔离

- 云函数依赖 `wx-server-sdk`（tcb API）→ **不能真调**
- 解决方案：**在每个云函数目录抽离 `core.ts`**，把不含 `wx-server-sdk` 调用的纯逻辑放到 `core.ts`
- 然后 `core.test.ts` 测试纯逻辑（`import` 即可，无需 mock）
- `index.ts` 只剩 `wx-server-sdk` 胶水代码（薄薄一层）

### 5.4 双重测试策略

- **A 类（vitest）**：100% 逻辑覆盖率，纯函数 + mock 边界
- **B 类（真实）**：每个云函数 1 个 smoke test，验证函数能联通、正确响应

### 5.5 `saygood-common` 复用

把 `core.ts` 注册到 `saygood-common/src/<funcname>.ts` 的 exports，让非云函数代码（如 `getConfig` 的前端调用）也能复用。

## 6. 实施顺序（待你确认）

按"先文档后代码"原则，建议：

1. **本次提交**：RUNBOOK.md 更新 + AGENTS.md 修复 + 本分析文档
2. **下次任务**：
   - 先修复 1 个 A2 测试做示范（建议 baidu-asr-key，失败最少）
   - 验证 `vi.mock` 模式可用
   - 再批量改 9 个 A2
3. **后续任务**：
   - 诊断 3 个 A1 失败
   - 启动 `core.ts` 抽离（先 1 个云函数做 POC，比如 `getConfig`）
   - 补 LLM/TTS/状态机覆盖

## 7. 关联文件

- `test/RUNBOOK.md` §3.1 覆盖矩阵（已更新）
- `test/RUNBOOK.md` §6.3 待办（已加 P0 修复项）
- `test/AGENTS.md`（已修复过期引用）
- `cloudfunctions/<name>/index.js`（待优化：抽离 `core.ts`）
- `saygood-common/src/`（待扩展：注册新 export）
