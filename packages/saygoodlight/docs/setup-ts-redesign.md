# setup.ts 重构设计文档

> **状态**: 待审核
> **日期**: 2026-06-20
> **范围**: test/setup.ts + 8 个 A2 测试文件 + test/_debug.test.ts
> **目标**: 让 48 个因 CJS/ESM interop 失败的测试全部跑通

---

## 一、背景与现状

### 1.1 失败现象

`npm test` 当前有 79 个失败用例，其中 **48 个（61%）根因相同**：
测试用 `import cloud from 'wx-server-sdk'` + `cloud.database = vi.fn(...)` 覆盖 mock，但云函数用 `const cloud = require('wx-server-sdk')` (CJS)。`vi.fn` 改的是 `module.exports.default`，而 `require` 拿到的是 `module.exports` 本身（含 `.default` 但本身没有 `.database`），mock 完全没传到云函数。

### 1.2 已有方案与失败

当前 `test/setup.ts` 用了 `Module._resolveFilename` hijack + `require.cache` 注入全局 mock，方向正确但有副作用问题：

```ts
// 当前 setup.ts:14-49
function createMockState() { ... }  // 创建全局共享 mock 对象

// 当前 setup.ts:51-74
function installGlobalMock() {
  const state = createMockState()  // 只在模块加载时创建一次
  ;(globalThis as any).__wxServerSdkMock = state
  // hijack + require.cache
}
```

**问题**: mock 对象全局共享。测试 A 给 `collection.get` 赋值新函数后，测试 B 看到的还是 A 的副作用。`beforeEach(setupWxMock)` 也没用，因为只重置了 `wx` 不重置 `__wxServerSdkMock`。

之前尝试过在 `beforeEach` 重置 `setupWxMock`，但因为只重置 `wx`（小程序全局）而不重置 `__wxServerSdkMock`（云函数 mock），导致 `baidu-asr-key` 出现 "Cannot set properties of undefined (setting 'get')"。

### 1.3 wx-server-sdk 模块结构

`node_modules/wx-server-sdk/index.js` 是 webpack bundle，关键点：
- `const cloud = new Cloud()` 在模块顶层创建实例
- `cloud.init()` 必须先调用，否则 `cloud.database()` 不可用
- `module.exports.default = cloud` —— 默认导出就是 cloud 实例

云函数用 `const cloud = require('wx-server-sdk')`：
- 拿到 `module.exports` 本身（不是 `.default`）
- `cloud.database()` 直接调用 `module.exports.database` = **undefined**

测试用 `import cloud from 'wx-server-sdk'`：
- 拿到 `module.exports.default`（cloud 实例）
- `cloud.database = vi.fn(...)` 改的是 cloud 实例

两边改的不是同一个对象，mock 失效。

---

## 二、目标

1. 让 `require('wx-server-sdk')` 在测试环境中拿到可控的 mock 对象
2. 每个测试用例的 mock 状态完全隔离，互不影响
3. 现有 8 个失败测试文件最小改动即可适配
4. 不破坏已通过的 9 个测试文件

---

## 三、方案设计

### 3.1 核心思路

**劫持 `Module._resolveFilename` + 每次 beforeEach 重新创建 mock 对象 + 通过 proxy 暴露给测试**

具体步骤：
1. 启动时一次性劫持 `require('wx-server-sdk')`，让它命中 require.cache 里的假模块
2. 假模块的 `exports` 是一个 getter，每次访问都返回最新的 mock 对象
3. 每个 beforeEach 重建 mock 对象，污染自动清除

### 3.2 实现细节

#### 3.2.1 setup.ts 结构

```ts
// test/setup.ts (新)
import { vi, beforeEach, afterEach } from 'vitest'

const MOCK_ID = '__wx_server_sdk_mock__'

function buildCloud() {
  // 返回新对象，所有方法都是普通函数（不用 vi.fn），
  // 测试需要时通过 mockCollection.get = vi.fn() 覆盖
  const collection: any = {
    doc: function(this: any) { return this },
    where: function(this: any) { return this },
    get: async () => ({ data: [] }),
    update: async () => ({}),
    add: async () => ({}),
    count: async () => ({ total: 0 }),
    remove: async () => ({}),
    orderBy: function(this: any) { return this }
  }
  const db: any = {
    collection: () => collection,
    command: { gt: (v:any)=>({_gt:v}), inc: (v:any)=>({_inc:v}), ... },
    serverDate: () => new Date()
  }
  const openApi = { request: async () => ({ result: {} }) }
  const cloud: any = {
    init: () => {},
    database: () => db,
    getWXContext: () => ({ OPENID: 'test-openid', CLIENTIP: '10.0.0.1' }),
    openapi: openApi,
    DYNAMIC_CURRENT_ENV: 'test-env'
  }
  return { cloud, db, collection, openApi }
}

let currentMock: ReturnType<typeof buildCloud>

function installHijack() {
  const Module = require('module')
  const originalResolve = Module._resolveFilename
  Module._resolveFilename = function(request: string, ...args: any[]) {
    if (request === 'wx-server-sdk') return MOCK_ID
    return originalResolve.call(this, request, ...args)
  }
}

function installMock() {
  currentMock = buildCloud()
  // 关键：exports 是 getter，每次 require 时返回 currentMock.cloud
  require.cache[MOCK_ID] = {
    id: MOCK_ID,
    filename: MOCK_ID,
    loaded: true,
    get exports() { return currentMock.cloud },
    set exports(v) { currentMock.cloud = v },
    children: [],
    paths: []
  } as any
}

installHijack()
installMock()

beforeEach(() => {
  installMock()  // 重建 mock，污染清零
})

afterEach(() => {
  // 清理
})

// 测试通过 getMock() 拿当前实例
export function getMock() { return currentMock }
```

#### 3.2.2 测试文件用法

```ts
// test/voice-manager/index.test.ts (新)
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getMock } from '../setup'
import * as mod from '../../cloudfunctions/voice-manager/index.js'

beforeEach(() => {
  // 不需要手动 setupWxMock，setup.ts 已处理 wx 全局
})

describe('voice-manager', () => {
  it('上传成功', async () => {
    const { collection } = getMock()
    collection.get = vi.fn()
      .mockResolvedValueOnce({ data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] })
      .mockResolvedValueOnce({ data: [{ value: 'k' }] })
    const result = await mod.main({ openid: 'o', token: 't', action: 'uploadVoice', ... }, {})
    expect(result.code).toBe(0)
  })
})
```

### 3.3 关键决策

#### 决策 1: getter 模式 vs 静态 exports

**选择**: getter 模式

原因：
- 静态 `exports: state.cloud` 会把引用冻结，beforeEach 重建的 state 不生效
- getter 模式每次 `require` 时返回最新的 `currentMock.cloud`
- 即使 require.cache 被命中，新 state 自动生效

#### 决策 2: beforeEach 重建 vs 浅重置

**选择**: 重建（allocate new object）

原因：
- 浅重置（`collection.get = defaultGet`）需要维护默认值表，容易遗漏
- 重建彻底，每次拿到全新对象，无残留
- 性能影响可忽略（每个测试前多创建几个空对象）

#### 决策 3: 云函数侧保持不动

**选择**: 不修改 cloudfunctions/*/index.js

原因：
- `patch_logic` 分支只改逻辑不动云函数
- 当前 mock 注入方案目标是让测试不修改源码也能跑

#### 决策 4: 不再用 vi.mock 工厂

**选择**: setup.ts 单一注入点，测试文件不调用 `vi.mock('wx-server-sdk')`

原因：
- `vi.mock` 对 CJS require 无效（vitest 已知限制）
- 多个 `vi.mock` 工厂冲突，已在 voice-manager 测试中见过
- 统一收口到 setup.ts

### 3.4 不在本设计范围

- `__mocks__/wx-server-sdk.js` 文件清理（untracked，完成后删除）
- `test/_debug.test.ts` 临时调试文件（untracked，完成后删除）
- 8 个测试文件的改造（下一步执行，本设计只定方案）

---

## 四、验证方案

### 4.1 单元验证

```bash
# 跑 debug 测试：每个 mock 方法都能覆盖
npx vitest run test/_debug.test.ts
# 期望：2/2 通过
```

### 4.2 集成验证

```bash
# 跑 baidu-asr-key（已知最复杂的 7 用例测试）
npx vitest run test/baidu-asr-key/
# 期望：所有用例通过

# 跑全量
npm test
# 期望：失败从 79 降到 < 30（剩余 P1/P2 范围）
```

### 4.3 回归保护

- 跑已通过的 9 个测试文件，确保 setup.ts 改造不破坏它们
- 特别关注：makestory-short-prompt.test.ts（不用 wx-server-sdk，wx mock 不能乱动）

---

## 五、风险与回退

### 5.1 风险

| 风险 | 影响 | 缓解 |
|------|------|------|
| getter 模式与 Vite 模块系统冲突 | mock 不生效 | 用 Node 原生 `require` + `Module._cache`，绕开 Vite |
| wx-server-sdk 的 require 时机早于 setup.ts | 部分 require 拿到空对象 | setup.ts 在顶层 import 即执行，确保早于测试文件 |
| beforeEach 重建导致 spy 失效 | 跨用例断言失败 | 测试用 `vi.fn()` 显式覆盖，不依赖原 mock 方法 |

### 5.2 回退方案

如果新方案全量失败：
- 退回到现有 setup.ts（用 installGlobalMock + Module._resolveFilename）
- 接受 79 个失败现状
- 把 8 个测试文件的失败列为已知问题，留待后续单独解决

---

## 六、实施步骤

1. 重写 `test/setup.ts`
2. 保留 `test/_debug.test.ts`（调试用），跑通后删除
3. 跑 baidu-asr-key 全量 → 期望 7/7 通过
4. 跑 8 个改造目标文件 → 期望全部通过
5. 跑全量 → 期望失败降到 < 30
6. 删除 `__mocks__/` 和 `test/_debug.test.ts`
7. 提交
