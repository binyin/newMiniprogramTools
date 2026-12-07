# 简化会员与额度体系 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将双会员（standard/max）、自定义音色播放配额、分享奖励余额的复杂体系，简化为"游客/会员"单一身份 + `users.daily_quota` 故事额度；自定义音色功能保留但不再消耗任何额度。

**Architecture:**
- `users` 表回滚到 `{ membership_type, membership_expire_date, daily_quota, daily_quota_date, received_share_reward_at }`。
- 每日额度上限来自 `system_config.default_daily_quota` / `member_daily_quota`；创建用户和每日重置时读取。
- 分享奖励直接增加 `users.daily_quota`。
- 自定义音色只影响 TTS provider 选择，不参与额度计算；`voice-manager.consumeVoiceQuota` 废弃。

**Tech Stack:** TypeScript, JavaScript (Node 18), wx-server-sdk, vitest, 微信云开发。

## Global Constraints

- 工业级应用，禁止硬编码，优先云配置。
- 完善的错误处理和恢复机制。
- 所有用户业务操作必须有日志记录。
- 所有错误必须有日志，且日志包含上下文。
- ts 模块化，一个文件聚焦一个功能，单个函数不超过 40 行。
- 每次完成一个 task 即提交 git。
- 云函数部署：`tcb fn code update <name> --dir <path>`；单个更新时只更新代码，不覆盖环境变量。
- 用中文对话。

## File Structure

| 文件 | 职责 |
|---|---|
| `services/membership.service.ts` | 会员状态判断：游客/会员二值 |
| `cloudfunctions/checkMembership/index.js` | 校验 token + 返回会员状态 + 返回今日剩余额度 |
| `cloudfunctions/consumeQuota/index.js` | 生成故事时扣减 `users.daily_quota`；写 `daily_usage` 审计 |
| `cloudfunctions/redeemCode/index.js` | 兑换码兑换：统一会员，按天续期，重置 daily_quota |
| `cloudfunctions/share-reward/index.js` | 分享奖励：直接 `daily_quota += share_reward_bonus` |
| `cloudfunctions/voice-manager/index.js` | 删除 `consumeVoiceQuota` action；保留上传/列表/删除 |
| `cloudfunctions/migrate-membership/index.js` | 一次性迁移：旧双会员结构 → 新单会员结构 |
| `cloudfunctions/getConfig/index.js` | 删除 `custom_voice_quota_*` 默认值 |
| `services/entitlement.service.ts` | 前端权益缓存：只保留 token + membershipType + expireDate + dailyQuota |
| `services/session-manager.ts` | `_resolveCustomVoiceRoleId` 不再消耗额度，直接返回角色 ID |
| `services/custom-voice.service.ts` | 删除 `checkCustomVoiceQuota` |
| `pages/settings/settings.js` | 删除自定义音色额度文本；简化会员展示 |
| `pages/settings/settings.wxml` | 删除 `customVoiceQuotaText` 展示 |
| `app.js` | 简化 `checkMembership` 调用与返回结构 |
| `PROJECT_GUIDE.md` | 更新 users 表设计、额度规则、会员规则 |

## 测试文件

| 文件 | 说明 |
|---|---|
| `test/membership.service.test.ts` | 新增：会员服务单测 |
| `test/checkMembership/index.test.ts` | 修改：适配简化后返回值 |
| `test/consumeQuota/index.test.ts` | 修改：改扣 `users.daily_quota` |
| `test/redeemCode/index.test.ts` | 修改：单会员兑换 |
| `test/share-reward/index.test.ts` | 修改：奖励加到 `daily_quota` |
| `test/voice-manager/index.test.ts` | 修改：删除 `consumeVoiceQuota` 相关用例 |
| `test/entitlement-membership.test.ts` | 修改：删除双会员/音色额度缓存字段 |
| `test/session-manager.test.ts` | 修改：custom 角色不再触发额度消耗 |
| `test/migrate-membership/index.test.ts` | 修改：迁移脚本目标结构变更 |

---

## Task 1: 简化 membership.service.ts

**Files:**
- Modify: `services/membership.service.ts`
- Create: `test/membership.service.test.ts`

**Interfaces:**
- Produces: `getEffectiveMembership(user): { isMember: boolean, expireDate: Date | null }`
- Produces: `getMembershipDailyQuota(isMember): number`（从 system_config 读取，本任务只做类型签名，具体实现放云函数）

### Step 1: Write the failing test

Create `test/membership.service.test.ts`:

```typescript
import { describe, it, expect } from 'vitest'
import { getEffectiveMembership } from '../services/membership.service'

describe('getEffectiveMembership', () => {
  it('新结构：会员未过期返回 isMember=true', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 1,
      membership_expire_date: future
    })
    expect(result.isMember).toBe(true)
    expect(result.expireDate).toEqual(new Date(future))
  })

  it('新结构：会员已过期返回 isMember=false', () => {
    const past = new Date(Date.now() - 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 1,
      membership_expire_date: past
    })
    expect(result.isMember).toBe(false)
    expect(result.expireDate).toBeNull()
  })

  it('游客返回 isMember=false', () => {
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null
    })
    expect(result.isMember).toBe(false)
    expect(result.expireDate).toBeNull()
  })

  it('兼容旧双会员：standard 有效视为会员', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null,
      standard_membership: { expire_date: future, is_active: true }
    })
    expect(result.isMember).toBe(true)
  })

  it('兼容旧双会员：max 有效视为会员', () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    const result = getEffectiveMembership({
      membership_type: 0,
      membership_expire_date: null,
      max_membership: { expire_date: future, is_active: true }
    })
    expect(result.isMember).toBe(true)
  })
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/membership.service.test.ts
```

Expected: FAIL, `getEffectiveMembership` signature/behavior does not match.

### Step 3: Write minimal implementation

Replace `services/membership.service.ts` with:

```typescript
/**
 * membership.service.ts - 会员等级服务
 *
 * 简化版：仅区分游客/会员
 */

export interface MembershipInfo {
  isMember: boolean
  expireDate: Date | null
}

/**
 * 获取生效的会员状态
 * 优先读新字段 membership_type + membership_expire_date
 * 兼容旧双会员字段 standard_membership / max_membership
 */
export function getEffectiveMembership(user: any): MembershipInfo {
  const now = Date.now()

  // 新结构
  if (user.membership_expire_date !== undefined) {
    const expire = user.membership_expire_date ? new Date(user.membership_expire_date).getTime() : 0
    if (user.membership_type === 1 && expire > now) {
      return { isMember: true, expireDate: new Date(expire) }
    }
    return { isMember: false, expireDate: null }
  }

  // 兼容旧双会员结构
  const standardExpire = user.standard_membership?.expire_date
    ? new Date(user.standard_membership.expire_date).getTime()
    : 0
  const maxExpire = user.max_membership?.expire_date
    ? new Date(user.max_membership.expire_date).getTime()
    : 0
  const oldExpire = user.membership_expire_date
    ? new Date(user.membership_expire_date).getTime()
    : 0

  let expireTime = 0
  if (maxExpire > now) expireTime = maxExpire
  else if (standardExpire > now) expireTime = standardExpire
  else if (user.membership_type === 1 && oldExpire > now) expireTime = oldExpire

  if (expireTime > now) {
    return { isMember: true, expireDate: new Date(expireTime) }
  }
  return { isMember: false, expireDate: null }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/membership.service.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add services/membership.service.ts test/membership.service.test.ts
git commit -m "refactor(membership): simplify to guest/member only"
```

---

## Task 2: 简化 checkMembership 云函数

**Files:**
- Modify: `cloudfunctions/checkMembership/index.js`
- Modify: `test/checkMembership/index.test.ts`

**Interfaces:**
- Consumes: `system_config.default_daily_quota`, `system_config.member_daily_quota`
- Produces: `{ code, allowed, reason?, membership_type, expire_date, daily_quota, remaining_quota }`

### Step 1: Write the failing test

Update `test/checkMembership/index.test.ts`，保留参数校验和 token 校验，修改业务断言：

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/checkMembership/index.js'
import { getMock } from '../setup'

let collection: any
let cloud: any

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  cloud = mock.cloud
  cloud.callFunction = async () => ({
    result: { config: { default_daily_quota: 5, member_daily_quota: 999 } }
  })
})

describe('checkMembership simplified', () => {
  it('缺少 openid 时返回 -1', async () => {
    const result = await mod.main({}, {})
    expect(result.code).toBe(-1)
  })

  it('token 无效时返回 -2', async () => {
    collection.get = async () => ({ data: [] })
    const result = await mod.main({ openid: 'o', token: 'bad' }, {})
    expect(result.code).toBe(-2)
  })

  it('新用户创建默认记录并返回游客额度', async () => {
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'new-user', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.allowed).toBe(true)
    expect(result.membership_type).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
  })

  it('游客返回 default_daily_quota', async () => {
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 3) return { data: [{ _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 5, daily_quota_date: new Date().toISOString().slice(0, 10) }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
  })

  it('会员返回 member_daily_quota', async () => {
    const future = new Date(Date.now() + 86400000).toISOString()
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 3) return { data: [{ _openid: 'o', membership_type: 1, membership_expire_date: future, daily_quota: 999, daily_quota_date: new Date().toISOString().slice(0, 10) }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.membership_type).toBe(1)
    expect(result.daily_quota).toBe(999)
    expect(result.remaining_quota).toBe(999)
  })

  it('额度耗尽时 allowed=false', async () => {
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 3) return { data: [{ _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: new Date().toISOString().slice(0, 10) }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.allowed).toBe(false)
    expect(result.remaining_quota).toBe(0)
  })

  it('跨天自动重置 daily_quota', async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx <= 2) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 3) return { data: [{ _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: yesterday }] }
      return { data: [] }
    })
    collection.update = vi.fn(async () => ({}))
    const result = await mod.main({ openid: 'o', token: 't' }, {})
    expect(result.code).toBe(0)
    expect(result.daily_quota).toBe(5)
    expect(result.remaining_quota).toBe(5)
    expect(collection.update).toHaveBeenCalled()
  })
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/checkMembership/index.test.ts
```

Expected: FAIL, 返回字段缺失或 daily_quota 逻辑不符。

### Step 3: Write minimal implementation

重写 `cloudfunctions/checkMembership/index.js`，核心函数如下：

```javascript
const DEFAULT_CONFIGS = {
  default_daily_quota: 5,
  member_daily_quota: 999
}

async function loadQuotaConfig(db) {
  const keys = ['default_daily_quota', 'member_daily_quota']
  const config = { ...DEFAULT_CONFIGS }
  try {
    for (const k of keys) {
      const res = await db.collection('system_config').where({ key: k }).get()
      if (res.data.length > 0) config[k] = Number(res.data[0].value)
    }
  } catch (err) {
    cloudLogger.warn('Member', 'loadQuotaConfig failed, fallback', { error: err.message })
  }
  return config
}

function isMember(user) {
  if (user.membership_type !== 1) return false
  if (!user.membership_expire_date) return false
  return new Date(user.membership_expire_date).getTime() > Date.now()
}

function getDailyQuota(config, user) {
  return isMember(user) ? config.member_daily_quota : config.default_daily_quota
}

function buildPeriodKey() {
  return new Date().toISOString().slice(0, 10)
}

async function ensureDailyQuota(db, user, config) {
  const today = buildPeriodKey()
  if (user.daily_quota_date === today) {
    return { quota: user.daily_quota || 0, date: today }
  }
  const quota = getDailyQuota(config, user)
  await db.collection('users').doc(user._id).update({
    data: {
      daily_quota: quota,
      daily_quota_date: today,
      updated_at: db.serverDate()
    }
  })
  return { quota, date: today }
}

async function createDefaultUser(db, openid, config) {
  const today = buildPeriodKey()
  const data = {
    _openid: openid,
    phone: '',
    membership_type: 0,
    membership_expire_date: null,
    daily_quota: config.default_daily_quota,
    daily_quota_date: today,
    received_share_reward_at: null,
    created_at: db.serverDate(),
    updated_at: db.serverDate()
  }
  await db.collection('users').add({ data })
  cloudLogger.info('Member', 'default user created', { openid })
  return { ...data, _id: 'new' }
}

exports.main = async (event, context) => {
  const { openid, token } = event
  cloudLogger.info('Member', 'checkMembership start', { openid })

  if (!openid || !token) {
    cloudLogger.error('Member', 'openid and token are required')
    return { code: -1, error: 'openid and token are required' }
  }

  try {
    const db = cloud.database()
    const tokenValid = await validateToken(db, openid, token)
    if (!tokenValid) {
      cloudLogger.warn('Member', 'token invalid', { openid })
      return { code: -2, error: 'token invalid' }
    }

    const config = await loadQuotaConfig(db)
    const userRes = await db.collection('users').where({ _openid: openid }).get()

    let user
    if (userRes.data.length === 0) {
      user = await createDefaultUser(db, openid, config)
    } else {
      user = userRes.data[0]
    }

    const { quota } = await ensureDailyQuota(db, user, config)
    const remaining = Math.max(0, quota)
    const member = isMember(user)

    cloudLogger.info('Member', 'checkMembership result', { openid, membership_type: member ? 1 : 0, daily_quota: quota, remaining_quota: remaining })

    return {
      code: 0,
      allowed: remaining > 0,
      reason: remaining <= 0 ? '今日额度已用完' : undefined,
      membership_type: member ? 1 : 0,
      expire_date: member ? user.membership_expire_date : null,
      daily_quota: quota,
      remaining_quota: remaining
    }
  } catch (err) {
    cloudLogger.error('Member', 'error', err)
    return { code: -1, error: err.message }
  }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/checkMembership/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/checkMembership/index.js test/checkMembership/index.test.ts
git commit -m "refactor(checkMembership): simplify to guest/member quota"
```

---

## Task 3: 简化 consumeQuota 云函数

**Files:**
- Modify: `cloudfunctions/consumeQuota/index.js`
- Modify: `test/consumeQuota/index.test.ts`

**Interfaces:**
- Consumes: `system_config.default_daily_quota`, `system_config.member_daily_quota`
- Produces: `{ code, remaining_quota, membership_type, daily_quota? }`

### Step 1: Write the failing test

Update `test/consumeQuota/index.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/consumeQuota/index.js'
import { getMock } from '../setup'

let collection: any
let cloud: any

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  cloud = mock.cloud
  cloud.callFunction = async () => ({
    result: { config: { default_daily_quota: 5, member_daily_quota: 999 } }
  })
})

describe('consumeQuota simplified', () => {
  it('缺少 openid 时返回 -1', async () => {
    const result = await mod.main({ token: 't' }, {})
    expect(result.code).toBe(-1)
  })

  it('token 无效时返回 -2', async () => {
    collection.get = async () => ({ data: [] })
    const result = await mod.main({ openid: 'o', token: 'bad' }, {})
    expect(result.code).toBe(-2)
  })

  it('游客首次扣减：daily_quota 5 -> 4', async () => {
    let callIdx = 0
    const today = new Date().toISOString().slice(0, 10)
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 2) return { data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 5, daily_quota_date: today }] }
      if (callIdx === 3) return { data: [{ _id: 'd1', story_count: 1 }] }
      return { data: [] }
    })
    let updated: any = null
    collection.update = vi.fn(async (args: any) => { updated = args.data; return {} })
    const result = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(4)
    expect(updated['daily_quota']).toEqual({ _inc: -1 })
  })

  it('游客额度为 0 时 remaining=0', async () => {
    let callIdx = 0
    const today = new Date().toISOString().slice(0, 10)
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 2) return { data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: today }] }
      if (callIdx === 3) return { data: [{ _id: 'd1', story_count: 5 }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(0)
  })

  it('会员扣减：daily_quota 999 -> 998', async () => {
    let callIdx = 0
    const future = new Date(Date.now() + 86400000).toISOString()
    const today = new Date().toISOString().slice(0, 10)
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 2) return { data: [{ _id: 'u1', _openid: 'o', membership_type: 1, membership_expire_date: future, daily_quota: 999, daily_quota_date: today }] }
      if (callIdx === 3) return { data: [{ _id: 'd1', story_count: 1 }] }
      return { data: [] }
    })
    const result = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(998)
  })

  it('跨天自动重置 daily_quota 后再扣减', async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
    let callIdx = 0
    collection.get = vi.fn(async () => {
      callIdx++
      if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
      if (callIdx === 2) return { data: [{ _id: 'u1', _openid: 'o', membership_type: 0, membership_expire_date: null, daily_quota: 0, daily_quota_date: yesterday }] }
      if (callIdx === 3) return { data: [{ _id: 'd1', story_count: 1 }] }
      return { data: [] }
    })
    let updated: any = null
    collection.update = vi.fn(async (args: any) => { updated = args.data; return {} })
    const result = await mod.main({ openid: 'o', token: 't', storyId: 's1' }, {})
    expect(result.code).toBe(0)
    expect(result.remaining_quota).toBe(4)
    expect(updated['daily_quota']).toEqual(4)
    expect(updated['daily_quota_date']).toBe(new Date().toISOString().slice(0, 10))
  })
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/consumeQuota/index.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

重写 `cloudfunctions/consumeQuota/index.js` 核心逻辑：

```javascript
const DEFAULT_CONFIGS = {
  default_daily_quota: 5,
  member_daily_quota: 999
}

async function loadQuotaConfig(db) {
  const keys = ['default_daily_quota', 'member_daily_quota']
  const config = { ...DEFAULT_CONFIGS }
  try {
    for (const k of keys) {
      const res = await db.collection('system_config').where({ key: k }).get()
      if (res.data.length > 0) config[k] = Number(res.data[0].value)
    }
  } catch (err) {
    cloudLogger.warn('Quota', 'loadQuotaConfig failed, fallback', { error: err.message })
  }
  return config
}

function isMember(user) {
  if (user.membership_type !== 1) return false
  if (!user.membership_expire_date) return false
  return new Date(user.membership_expire_date).getTime() > Date.now()
}

function getDailyQuota(config, user) {
  return isMember(user) ? config.member_daily_quota : config.default_daily_quota
}

function buildPeriodKey() {
  return new Date().toISOString().slice(0, 10)
}

async function ensureDailyQuota(db, user, config) {
  const today = buildPeriodKey()
  if (user.daily_quota_date === today) {
    return { quota: Number(user.daily_quota) || 0, date: today }
  }
  const quota = getDailyQuota(config, user)
  await db.collection('users').doc(user._id).update({
    data: {
      daily_quota: quota,
      daily_quota_date: today,
      updated_at: db.serverDate()
    }
  })
  return { quota, date: today }
}

async function recordDailyUsage(db, openid, today, prompt) {
  const usageRes = await db.collection('daily_usage').where({ _openid: openid, date: today }).get()
  const usageDetail = { prompt: (prompt || '').slice(0, 20), created_at: new Date() }
  if (usageRes.data.length === 0) {
    await db.collection('daily_usage').add({
      data: {
        _openid: openid,
        date: today,
        story_count: 1,
        usage_details: [usageDetail],
        created_at: db.serverDate()
      }
    })
  } else {
    await db.collection('daily_usage').doc(usageRes.data[0]._id).update({
      data: {
        story_count: db.command.inc(1),
        usage_details: db.command.push(usageDetail)
      }
    })
  }
}

exports.main = async (event, context) => {
  const { openid, token, storyId, prompt } = event

  cloudLogger.info('Quota', 'consumeQuota start', { openid, storyId })

  if (!openid || !token) {
    cloudLogger.error('Quota', 'openid and token are required')
    return { code: -1, error: 'openid and token are required' }
  }

  try {
    const db = cloud.database()
    const tokenValid = await validateToken(db, openid, token)
    if (!tokenValid) {
      cloudLogger.warn('Quota', 'token invalid', { openid })
      return { code: -2, error: 'token invalid' }
    }

    const config = await loadQuotaConfig(db)
    const today = buildPeriodKey()

    const userRes = await db.collection('users').where({ _openid: openid }).get()
    if (userRes.data.length === 0) {
      cloudLogger.warn('Quota', 'user not found', { openid })
      return { code: -1, error: '用户不存在' }
    }

    const user = userRes.data[0]
    const { quota } = await ensureDailyQuota(db, user, config)

    if (quota <= 0) {
      cloudLogger.info('Quota', 'quota exhausted', { openid })
      return { code: 0, remaining_quota: 0, membership_type: user.membership_type || 0, daily_quota: 0 }
    }

    await db.collection('users').doc(user._id).update({
      data: {
        daily_quota: db.command.inc(-1),
        updated_at: db.serverDate()
      }
    })

    await recordDailyUsage(db, openid, today, prompt)

    const remaining = quota - 1
    cloudLogger.info('Quota', 'consumeQuota complete', { openid, remaining })

    return {
      code: 0,
      remaining_quota: remaining,
      membership_type: user.membership_type || 0,
      daily_quota: remaining
    }
  } catch (err) {
    cloudLogger.error('Quota', 'consumeQuota error', { message: err.message, stack: err.stack, openid })
    return { code: -1, error: err.message }
  }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/consumeQuota/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/consumeQuota/index.js test/consumeQuota/index.test.ts
git commit -m "refactor(consumeQuota): consume users.daily_quota directly"
```

---

## Task 4: 简化 redeemCode 云函数

**Files:**
- Modify: `cloudfunctions/redeemCode/index.js`
- Modify: `test/redeemCode/index.test.ts`

**Interfaces:**
- Produces: `{ code, message, membership_type, expire_date }`

### Step 1: Write the failing test

更新 `test/redeemCode/index.test.ts`，保留参数校验/限流/码状态检查，修改兑换结果断言：

```typescript
it('新用户成功兑换并创建 user 记录', async () => {
  const validCode = makeValidCode()
  let callIdx = 0
  collection.get = vi.fn(async () => {
    callIdx++
    if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
    if (callIdx === 2) return { data: [] }
    if (callIdx === 3) return { data: [] }
    if (callIdx === 4) return { data: [{ code: validCode, status: 0, type: 'MONTH', expired_at: new Date(Date.now() + 86400000).toISOString() }] }
    if (callIdx === 5) return { data: [] }
    return { data: [] }
  })
  collection.add = vi.fn(async () => ({ _id: 'new' }))
  collection.update = vi.fn(async () => ({}))
  const result = await mod.main({ code: validCode, openid: 'new-user', token: 't' }, {})
  expect(result.code).toBe(0)
  expect(result.membership_type).toBe(1)
  expect(result.expire_date).toBeTruthy()
})

it('老用户续期会员', async () => {
  const validCode = makeValidCode()
  const futureExpire = new Date(Date.now() + 30 * 86400000).toISOString()
  let callIdx = 0
  collection.get = vi.fn(async () => {
    callIdx++
    if (callIdx === 1) return { data: [{ token: 't', is_active: true, expires: Date.now() + 1e5 }] }
    if (callIdx === 2) return { data: [] }
    if (callIdx === 3) return { data: [] }
    if (callIdx === 4) return { data: [{ code: validCode, status: 0, type: 'QUARTER', expired_at: new Date(Date.now() + 86400000).toISOString() }] }
    if (callIdx === 5) return { data: [{ _openid: 'existing-user', membership_type: 1, membership_expire_date: futureExpire }] }
    return { data: [] }
  })
  collection.update = vi.fn(async () => ({}))
  const result = await mod.main({ code: validCode, openid: 'existing-user', token: 't' }, {})
  expect(result.code).toBe(0)
  expect(result.membership_type).toBe(1)
})
```

删除或修改原有 standard/max 相关断言。

### Step 2: Run test to verify it fails

```bash
npx vitest run test/redeemCode/index.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

修改 `cloudfunctions/redeemCode/index.js` 中事务处理部分：

```javascript
const TYPE_DAYS = {
  'MONTH': 30,
  'QUARTER': 90,
  'YEAR': 365
}

function computeNewExpireDate(currentExpireDate, typeDays) {
  const currentExpire = currentExpireDate ? new Date(currentExpireDate).getTime() : 0
  const base = currentExpire > Date.now() ? currentExpire : Date.now()
  return new Date(base + typeDays * 24 * 60 * 60 * 1000)
}

// 在 transaction 内部：
const typeDays = TYPE_DAYS[codeRecord.type] || 30
const newExpireTime = computeNewExpireDate(
  userRes.data.length > 0 ? userRes.data[0].membership_expire_date : null,
  typeDays
)

if (userRes.data.length === 0) {
  await transaction.collection('users').add({
    data: {
      _openid: openid,
      phone: '',
      membership_type: 1,
      membership_expire_date: newExpireTime,
      daily_quota: memberDailyQuota,  // 从配置读取
      daily_quota_date: new Date().toISOString().slice(0, 10),
      received_share_reward_at: null,
      created_at: db.serverDate(),
      updated_at: db.serverDate()
    }
  })
} else {
  await transaction.collection('users').where({ _openid: openid }).update({
    data: {
      membership_type: 1,
      membership_expire_date: newExpireTime,
      daily_quota: memberDailyQuota,
      daily_quota_date: new Date().toISOString().slice(0, 10),
      updated_at: db.serverDate()
    }
  })
}
```

返回时：

```javascript
return {
  code: 0,
  message: '兑换成功',
  membership_type: 1,
  expire_date: newExpireTime.toISOString()
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/redeemCode/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/redeemCode/index.js test/redeemCode/index.test.ts
git commit -m "refactor(redeemCode): single membership type, reset daily_quota on redeem"
```

---

## Task 5: 简化 share-reward 云函数

**Files:**
- Modify: `cloudfunctions/share-reward/index.js`
- Modify: `test/share-reward/index.test.ts`

**Interfaces:**
- Consumes: `system_config.share_reward_bonus`
- Produces: `{ code, fromAdded, toAdded, isNewReceiver }`

### Step 1: Write the failing test

更新 `test/share-reward/index.test.ts`：

```typescript
it('新接收方：双方 daily_quota +5', async () => {
  let addedRecord: any = null
  const updates: any[] = []
  const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 2 }
  const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 0, received_share_reward_at: null }

  collection.add = async (args: any) => { addedRecord = args.data; return { _id: args.data._id } }
  collection.where = function (this: any, q: any) { return this }
  collection.get = async () => ({ data: [fromUser, toUser] })
  collection.doc = function (this: any, id: string) {
    return { update: async (args: any) => { updates.push({ id, args }); return { updated: 1 } } }
  }

  const result = await mod.main({
    action: 'claim',
    shareId: 'newClaim1234567890ab',
    fromOpenid: fromUser._openid,
    toOpenid: toUser._openid,
    prompt: 'test prompt',
    voiceUri: 'speech:test:uri'
  }, {})

  expect(result.code).toBe(0)
  expect(result.fromAdded).toBe(5)
  expect(result.toAdded).toBe(5)
  expect(result.isNewReceiver).toBe(true)

  const fromUpdate = updates.find(u => u.id === fromUser._id)
  const toUpdate = updates.find(u => u.id === toUser._id)
  expect(fromUpdate.args.data.daily_quota).toBe(7)
  expect(toUpdate.args.data.daily_quota).toBe(5)
  expect(toUpdate.args.data.received_share_reward_at).toBeTruthy()
})

it('老接收方：只给分享方 +5', async () => {
  const updates: any[] = []
  const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 0 }
  const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 100, received_share_reward_at: new Date('2025-01-01') }

  collection.add = async (args: any) => ({ _id: args.data._id })
  collection.get = async () => ({ data: [fromUser, toUser] })
  collection.doc = function (this: any, id: string) {
    return { update: async (args: any) => { updates.push({ id, args }); return { updated: 1 } } }
  }

  const result = await mod.main({
    action: 'claim',
    shareId: 'oldClaim1234567890ab',
    fromOpenid: fromUser._openid,
    toOpenid: toUser._openid,
    prompt: 'old receiver',
    voiceUri: null
  }, {})

  expect(result.code).toBe(0)
  expect(result.fromAdded).toBe(5)
  expect(result.toAdded).toBe(0)

  const fromUpdate = updates.find(u => u.id === fromUser._id)
  const toUpdate = updates.find(u => u.id === toUser._id)
  expect(fromUpdate.args.data.daily_quota).toBe(5)
  expect(toUpdate).toBeUndefined()
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/share-reward/index.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

修改 `cloudfunctions/share-reward/index.js`：

```javascript
const SHARE_REWARD_BONUS = 5

async function loadShareRewardBonus(db) {
  try {
    const res = await db.collection('system_config').where({ key: 'share_reward_bonus' }).get()
    if (res.data.length > 0) return Number(res.data[0].value)
  } catch (err) {
    // fallback
  }
  return SHARE_REWARD_BONUS
}

// 在 claim 逻辑中：
const bonus = await loadShareRewardBonus(db)

// 给分享方加额度
await transaction.collection('users').doc(fromUser._id).update({
  data: {
    daily_quota: db.command.inc(bonus),
    updated_at: db.serverDate()
  }
})

// 新接收方额外加额度并标记
if (!toUser.received_share_reward_at) {
  await transaction.collection('users').doc(toUser._id).update({
    data: {
      daily_quota: db.command.inc(bonus),
      received_share_reward_at: db.serverDate(),
      updated_at: db.serverDate()
    }
  })
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/share-reward/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/share-reward/index.js test/share-reward/index.test.ts
git commit -m "refactor(share-reward): add reward to users.daily_quota"
```

---

## Task 6: 简化 voice-manager 云函数

**Files:**
- Modify: `cloudfunctions/voice-manager/index.js`
- Modify: `test/voice-manager/index.test.ts`

**Interfaces:**
- 删除 `consumeVoiceQuota` action
- 保留 `checkQuota` / `uploadVoice` / `listVoices` / `deleteVoice` / `checkConsent` / `recordConsent` / `listMyShares`

### Step 1: Write the failing test

修改 `test/voice-manager/index.test.ts`：
- 删除整个 `describe('consumeVoiceQuota', ...)` 块
- 删除 `describe('consumeVoiceQuota - 分享奖励优先', ...)` 块
- 删除 `describe('consumeVoiceQuota - isSharedVoice', ...)` 块
- 保留其他测试

### Step 2: Run test to verify it fails

```bash
npx vitest run test/voice-manager/index.test.ts
```

Expected: FAIL or 测试通过但含有不再需要的 consumeVoiceQuota 测试（删除后应 PASS）。

### Step 3: Write minimal implementation

在 `cloudfunctions/voice-manager/index.js` 中：
- 删除 `consumeVoiceQuota` 函数
- 删除 `loadVoiceQuotaConfig` 函数
- 删除 `DEFAULT_VOICE_QUOTA_CONFIG` 常量
- 在 `exports.main` 的 switch 中删除 `case 'consumeVoiceQuota'`
- 删除 `custom_voice_usage` / `share_bonus_remaining` 相关引用

### Step 4: Run test to verify it passes

```bash
npx vitest run test/voice-manager/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/voice-manager/index.js test/voice-manager/index.test.ts
git commit -m "refactor(voice-manager): remove consumeVoiceQuota action"
```

---

## Task 7: 简化 entitlement.service.ts

**Files:**
- Modify: `services/entitlement.service.ts`
- Modify: `test/entitlement-membership.test.ts`

**Interfaces:**
- `MembershipCache`: `{ membershipType, expireDate, dailyQuota, remainingQuota }`
- 删除 `consumeCustomVoiceQuota`、`customRoleLimit`、`customRoleCount`、`customVoiceQuota`

### Step 1: Write the failing test

更新 `test/entitlement-membership.test.ts`：

```typescript
describe('EntitlementService checkQuota simplified', () => {
  let svc: EntitlementService
  beforeEach(() => {
    vi.clearAllMocks()
    svc = new EntitlementService()
  })

  it('checkQuota 成功后缓存简化字段', async () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    const fakeRes = {
      code: 0, allowed: true,
      membership_type: 1,
      expire_date: '2026-12-14T16:45:31.839Z',
      daily_quota: 999,
      remaining_quota: 998
    }
    vi.mocked(cloudRecovery.callWithRecovery).mockResolvedValue({ result: fakeRes } as any)
    await svc.checkQuota('openid_x', 't1')
    const m = svc.getMembership()
    expect(m).not.toBeNull()
    expect(m!.membershipType).toBe(1)
    expect(m!.expireDate).toBe('2026-12-14')
    expect(m!.dailyQuota).toBe(999)
    expect(m!.remainingQuota).toBe(998)
    expect((m as any).customRoleCount).toBeUndefined()
  })
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/entitlement-membership.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

重写 `services/entitlement.service.ts`：

```typescript
import { logger } from '../utils/logger.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'

export interface MembershipCache {
  membershipType: number
  expireDate: string | null
  dailyQuota: number
  remainingQuota: number
}

export interface EntitlementCache {
  token: string
  tokenExpires: number
  membership: MembershipCache | null
}

export interface ConsumeResult {
  remaining: number
  success: boolean
}

export class EntitlementService {
  private cache: EntitlementCache | null = null

  init(authData: any): void {
    const oldMembership = this.cache?.membership || null
    this.cache = {
      token: authData?.token || '',
      tokenExpires: authData?.expires_timestamp || 0,
      membership: oldMembership
    }
  }

  canRecord(): { allowed: boolean; reason?: string } {
    if (!this.cache) return { allowed: false, reason: 'notReady' }
    if (!this.cache.token || this.cache.tokenExpires < Date.now()) {
      return { allowed: false, reason: 'tokenExpired' }
    }
    return { allowed: true }
  }

  async checkQuota(openid: string, token: string): Promise<{ allowed: boolean; reason?: string }> {
    try {
      logger.debug('Entitlement', 'checkQuota start', { openid: openid?.substring(0, 8) + '...' })
      const result = await callWithRecovery('checkMembership', { openid, token })
      const res = result?.result || result
      logger.info('Entitlement', 'checkQuota response', { code: res?.code, allowed: res?.allowed })
      if (res?.code === 0) {
        this.setMembership(this.mapCheckQuotaResponse(res))
        return { allowed: res.allowed, reason: res.reason }
      }
      logger.error('Entitlement', 'checkQuota failed', { code: res?.code, error: res?.error })
      return { allowed: false, reason: 'checkFailed' }
    } catch (e) {
      logger.error('Entitlement', 'checkQuota error', e as Error, { openid })
      return { allowed: false, reason: 'checkFailed' }
    }
  }

  async consumeQuota(storyId: string, prompt: string = ''): Promise<ConsumeResult> {
    if (!this.cache) {
      logger.error('Entitlement', 'consumeQuota', new Error('cache not initialized'), {})
      return { remaining: 0, success: false }
    }

    const openid = (wx as any).getStorageSync('openid') || ''
    const token = this.cache.token

    if (!openid || !token) {
      logger.error('Entitlement', 'consumeQuota', new Error('missing credentials'), {})
      return { remaining: 0, success: false }
    }

    try {
      const result = await callWithRecovery('consumeQuota', { openid, token, storyId, prompt })
      const res = result?.result || result
      if (res?.code === 0) {
        this.updateRemainingQuota(res.remaining_quota)
        return { remaining: res.remaining_quota, success: true }
      }
      return { remaining: 0, success: false }
    } catch (e) {
      logger.error('Entitlement', 'consumeQuota error', e as Error, { storyId })
      return { remaining: 0, success: false }
    }
  }

  // 删除 consumeCustomVoiceQuota

  getMembership(): MembershipCache | null {
    return this.cache?.membership || null
  }

  private mapCheckQuotaResponse(res: any): Partial<MembershipCache> {
    return {
      membershipType: res.membership_type || 0,
      expireDate: res.expire_date ? res.expire_date.split('T')[0] : null,
      dailyQuota: res.daily_quota || 0,
      remainingQuota: res.remaining_quota || 0
    }
  }

  setMembership(data: Partial<MembershipCache>): void {
    if (!this.cache) return
    this.cache.membership = { ...(this.cache.membership || {}), ...data } as MembershipCache
  }

  updateRemainingQuota(remaining: number): void {
    if (!this.cache?.membership) return
    this.cache.membership.remainingQuota = remaining
  }

  getState(): EntitlementCache | null {
    return this.cache ? { ...this.cache } : null
  }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/entitlement-membership.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add services/entitlement.service.ts test/entitlement-membership.test.ts
git commit -m "refactor(entitlement): simplify cache, remove custom voice quota"
```

---

## Task 8: 简化 session-manager.ts

**Files:**
- Modify: `services/session-manager.ts`
- Modify: `test/session-manager.test.ts`

### Step 1: Write the failing test

在 `test/session-manager.test.ts` 中新增/修改：

```typescript
it('custom 角色不再消耗额度，直接解析 URI', async () => {
  const getVoiceUriSpy = vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_voice_id_xyz' as any)
  const entitlement = {
    consumeCustomVoiceQuota: vi.fn()
  }
  ;(getApp as any).mockReturnValue({ entitlement })
  const r = await resolveVoiceConfig('custom_beta11')
  expect(r.ttsVoiceId).toBe('siliconflow-custom')
  expect(r.customVoiceUri).toBe('speech:fake_voice_id_xyz')
  expect(entitlement.consumeCustomVoiceQuota).not.toHaveBeenCalled()
  getVoiceUriSpy.mockRestore()
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/session-manager.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

修改 `services/session-manager.ts` 中的 `_resolveCustomVoiceRoleId`：

```typescript
private async _resolveCustomVoiceRoleId(selectedRoleId: string): Promise<string> {
  // 自定义音色不再消耗额度，只查 URI 是否存在
  const voiceUri = await getVoiceUriByRoleId(selectedRoleId)
  if (voiceUri) {
    logger.info('SessionManager', 'CustomVoiceRole_Resolved', { selectedRoleId, voiceUri })
    return selectedRoleId
  }
  logger.warn('SessionManager', 'CustomVoiceRoleNotFound_FallbackDefault', { selectedRoleId })
  return DEFAULT_ROLE_ID
}
```

同时删除 `session-manager.ts` 中对 `entitlement.consumeCustomVoiceQuota` 的 import 和调用。

### Step 4: Run test to verify it passes

```bash
npx vitest run test/session-manager.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add services/session-manager.ts test/session-manager.test.ts
git commit -m "refactor(session-manager): custom voice no longer consumes quota"
```

---

## Task 9: 简化 custom-voice.service.ts

**Files:**
- Modify: `services/custom-voice.service.ts`

### Step 1: Write the failing test

删除 `test/` 中任何引用 `checkCustomVoiceQuota` 的测试（如果有）。当前 `test/` 中无直接测试，可跳过新增测试。

### Step 2: Run test to verify it fails

```bash
npx vitest run test/voice-manager/index.test.ts
```

Expected: 不相关，跳过。

### Step 3: Write minimal implementation

修改 `services/custom-voice.service.ts`：
- 删除 `checkCustomVoiceQuota` 函数导出
- 保留 `loadCustomVoices`、`uploadCustomVoice`、`deleteCustomVoice`、`getVoiceUriByRoleId`

### Step 4: Run test to verify it passes

```bash
npx vitest run test/custom-voice.test.ts 2>/dev/null || echo "no custom-voice unit test"
```

Expected: 无该测试文件或 PASS。

### Step 5: Commit

```bash
git add services/custom-voice.service.ts
git commit -m "refactor(custom-voice): remove checkCustomVoiceQuota"
```

---

## Task 10: 简化 settings 页面

**Files:**
- Modify: `pages/settings/settings.js`
- Modify: `pages/settings/settings.wxml`
- Modify: `test/settings.test.js`

### Step 1: Write the failing test

更新 `test/settings.test.js`（如有相关断言）：
- 删除对 `customVoiceQuotaText` 的断言
- 保留 `customRoleLimit` / `customRoleCount` 相关断言（角色数量上限保留）

### Step 2: Run test to verify it fails

```bash
npx vitest run test/settings.test.js
```

Expected: FAIL.

### Step 3: Write minimal implementation

修改 `pages/settings/settings.js`：
- 删除 `customVoiceQuotaText` data 字段和加载逻辑
- 简化 `_refreshMembershipFromCloud` 中 `setMembership` 调用，只传简化字段
- 删除 `_buildCustomVoiceQuotaText` 方法

修改 `pages/settings/settings.wxml`：
- 删除包含 `customVoiceQuotaText` 的 `role-hint` 块

### Step 4: Run test to verify it passes

```bash
npx vitest run test/settings.test.js
```

Expected: PASS.

### Step 5: Commit

```bash
git add pages/settings/settings.js pages/settings/settings.wxml test/settings.test.js
git commit -m "refactor(settings): remove custom voice quota display"
```

---

## Task 11: 简化 app.js

**Files:**
- Modify: `app.js`

### Step 1: Write the failing test

无需新增测试，`app.js` 通过集成测试覆盖。

### Step 2: Run test to verify it fails

```bash
npx vitest run test/startup-logs.test.ts
```

Expected: 可能 PASS，但逻辑需要更新。

### Step 3: Write minimal implementation

修改 `app.js` 中的 `checkMembership`：

```javascript
async checkMembership(openid) {
  try {
    const result = await wx.cloud.callFunction({
      name: 'checkMembership',
      data: { openid }
    })
    const r = result.result || {}
    return {
      membership_type: r.membership_type || 0,
      remaining_quota: r.remaining_quota || 0,
      expire_date: r.expire_date || null,
      allowed: r.allowed
    }
  } catch (e) {
    logger.error('App', 'checkMembership error', e, {})
    return { membership_type: 0, remaining_quota: 0, expire_date: null, allowed: false }
  }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/startup-logs.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add app.js
git commit -m "refactor(app): simplify checkMembership response handling"
```

---

## Task 12: 改造 migrate-membership 云函数

**Files:**
- Modify: `cloudfunctions/migrate-membership/index.js`
- Modify: `test/migrate-membership/index.test.ts`

### Step 1: Write the failing test

更新 `test/migrate-membership/index.test.ts`：

```typescript
it('迁移旧双会员用户到新结构', async () => {
  collection.get = vi.fn()
    .mockResolvedValueOnce({ data: [{ _id: 'u1', _openid: 'o1', membership_type: 0, standard_membership: { expire_date: null, is_active: false }, max_membership: { expire_date: null, is_active: false } }] })
  collection.update = vi.fn(async () => ({}))
  const result = await mod.main({ action: 'migrate' }, {})
  expect(result.success).toBe(true)
  expect(collection.update).toHaveBeenCalled()
})
```

### Step 2: Run test to verify it fails

```bash
npx vitest run test/migrate-membership/index.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

重写 `cloudfunctions/migrate-membership/index.js`：

```javascript
async function migrateUser(db, user, config) {
  const now = Date.now()
  const standard = user.standard_membership?.expire_date
  const max = user.max_membership?.expire_date
  const old = user.membership_expire_date

  let expireTime = 0
  if (max && new Date(max).getTime() > now) expireTime = new Date(max).getTime()
  else if (standard && new Date(standard).getTime() > now) expireTime = new Date(standard).getTime()
  else if (user.membership_type === 1 && old && new Date(old).getTime() > now) expireTime = new Date(old).getTime()

  const isMember = expireTime > now
  const today = new Date().toISOString().slice(0, 10)

  await db.collection('users').doc(user._id).update({
    data: {
      membership_type: isMember ? 1 : 0,
      membership_expire_date: isMember ? new Date(expireTime) : null,
      daily_quota: isMember ? config.member_daily_quota : config.default_daily_quota,
      daily_quota_date: today,
      received_share_reward_at: user.received_share_reward_at || null,
      updated_at: db.serverDate()
    }
  })

  return { migrated: true, isMember }
}
```

### Step 4: Run test to verify it passes

```bash
npx vitest run test/migrate-membership/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/migrate-membership/index.js test/migrate-membership/index.test.ts
git commit -m "refactor(migrate-membership): migrate to single membership + daily_quota"
```

---

## Task 13: 更新 getConfig 默认值

**Files:**
- Modify: `cloudfunctions/getConfig/index.js`

### Step 1: Write the failing test

更新 `test/getConfig/index.test.ts`：
- 删除对 `custom_voice_quota_*` 默认值的断言
- 新增 `share_reward_bonus` 默认值断言（如果需要）

### Step 2: Run test to verify it fails

```bash
npx vitest run test/getConfig/index.test.ts
```

Expected: FAIL.

### Step 3: Write minimal implementation

修改 `cloudfunctions/getConfig/index.js`：
- 删除 `custom_voice_quota_none_daily` / `standard_monthly` / `max_monthly` 默认值
- 新增 `share_reward_bonus` 默认值 5

### Step 4: Run test to verify it passes

```bash
npx vitest run test/getConfig/index.test.ts
```

Expected: PASS.

### Step 5: Commit

```bash
git add cloudfunctions/getConfig/index.js test/getConfig/index.test.ts
git commit -m "refactor(getConfig): replace voice quota configs with share_reward_bonus"
```

---

## Task 14: 更新 PROJECT_GUIDE.md

**Files:**
- Modify: `PROJECT_GUIDE.md`

### Step 1: Write the failing test

无需测试。

### Step 2: Run test to verify it fails

跳过。

### Step 3: Write minimal implementation

修改 `PROJECT_GUIDE.md`：
- 更新 `users` 集合字段说明
- 更新 `system_config` 配置表
- 更新会员规则章节
- 更新自定义音色配额说明（删除额度说明，保留角色数量上限）
- 更新额度管理流程图

### Step 4: Run test to verify it passes

```bash
# 无需运行测试，但确保文档无语法错误
grep -n "standard_membership\|max_membership\|custom_voice_usage\|custom_voice_quota" PROJECT_GUIDE.md || true
```

Expected: 无旧字段残留（或仅有历史说明）。

### Step 5: Commit

```bash
git add PROJECT_GUIDE.md
git commit -m "docs(PROJECT_GUIDE): update membership and quota design"
```

---

## Self-Review

### Spec coverage

| 需求 | 对应 Task |
|---|---|
| users 表回滚到单会员 | Task 1, 12 |
| daily_quota 落到 users 表 | Task 2, 3 |
| 系统配置只在创建/重置时读 | Task 2, 3, 12 |
| 分享奖励加到 daily_quota | Task 5 |
| 分享标记保留 | Task 5, 12 |
| 自定义音色额度取消 | Task 6, 7, 8, 9, 10 |
| 兑换码回滚单会员 | Task 4 |
| 能审计 | Task 3, 4, 5 保留 daily_usage/membership_history/share_records |

### Placeholder scan

- 无 TBD/TODO/实现 later
- 每个 step 都包含具体代码或命令
- 文件路径均为绝对路径（相对于项目根）

### Type consistency

- `MembershipInfo` / `MembershipCache` 字段统一
- `daily_quota_date` 统一为 `'YYYY-MM-DD'` 字符串
- `membership_type` 统一为 `0 | 1`

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-06-24-simplify-membership-quota.md`.**

Two execution options:

**1. Subagent-Driven (recommended)** - Dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints for review.

**Which approach?**
