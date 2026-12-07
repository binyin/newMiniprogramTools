# Membership 全局缓存 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 设置页先显缓存秒开、再异步刷新，消除 onShow/onLoad 重复云调用。

**Architecture:** 扩展 `EntitlementService` 单例 cache 加 `membership` 字段。3 个刷新时机（checkQuota/consumeQuota/设置页 onShow）写 cache，1 个读取（设置页 onShow 先显后刷）。本地零计算，纯服务端返回值快照。

**Tech Stack:** TypeScript, vitest, 微信小程序 Page 生命周期

## Global Constraints

- 测试用 vitest，命令 `npm test` 或 `npx vitest run <file>`
- wx/getApp 在测试里由 `test/wx-mock.ts` + `test/setup.ts` 全局 mock
- 云函数测试通过 `test/setup.ts` 的 wx-server-sdk hijack mock
- 单个函数不超过 20 行
- 禁止裸奔 console.log，用结构化 logger
- ts 模块化，一个文件聚焦一个功能
- 完成即提交 git

---

## File Structure

| 文件 | 操作 | 职责 |
|------|------|------|
| `services/entitlement.service.ts` | 修改 | 加 MembershipCache 接口 + 3 个方法 + checkQuota/consumeQuota 写 cache |
| `test/entitlement-membership.test.ts` | 新建 | EntitlementService membership 缓存单元测试 |
| `pages/settings/settings.js` | 修改 | loadMembershipInfo 先显缓存、onShow 去重、_refreshMembershipFromCloud diff、redeem 写 cache |
| `pages/index/index.logic.ts` | 修改 | redeem 成功写 cache |

---

## Task 1: EntitlementService — MembershipCache 接口与缓存读写

**Files:**
- Modify: `services/entitlement.service.ts:4-22`（接口 + init）
- Test: `test/entitlement-membership.test.ts`

**Interfaces:**
- Produces: `MembershipCache` 接口、`getMembership()`、`setMembership(data)`、`updateRemainingQuota(n)`、`init` 保留 membership

- [ ] **Step 1: 写失败测试 — init 保留旧 membership**

新建 `test/entitlement-membership.test.ts`：

```typescript
import { describe, it, expect, beforeEach } from 'vitest'
import { EntitlementService } from '../services/entitlement.service'

describe('EntitlementService membership cache', () => {
  let svc: EntitlementService
  beforeEach(() => { svc = new EntitlementService() })

  it('init 首次调用 membership 为 null', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    expect(svc.getMembership()).toBeNull()
  })

  it('init 二次调用保留旧 membership', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ level: 'standard', membershipType: 1, remainingQuota: 5 })
    svc.init({ token: 't2', expires_timestamp: 8888 })
    expect(svc.getMembership()?.level).toBe('standard')
    expect(svc.getMembership()?.remainingQuota).toBe(5)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: FAIL — `svc.getMembership is not a function`

- [ ] **Step 3: 最小实现 — 接口 + init + getMembership + setMembership**

修改 `services/entitlement.service.ts`：

```typescript
export interface MembershipCache {
  level: string
  membershipType: number
  expireDate: string | null
  standardExpireDate: string | null
  maxExpireDate: string | null
  dailyQuota: number
  remainingQuota: number
  customRoleLimit: number
  customRoleCount: number
  customVoiceQuota: object | null
}

export interface EntitlementCache {
  token: string
  tokenExpires: number
  membership: MembershipCache | null
}
```

`init` 改为保留旧 membership：

```typescript
  init(authData: any): void {
    const oldMembership = this.cache?.membership || null
    this.cache = {
      token: authData?.token || '',
      tokenExpires: authData?.expires_timestamp || 0,
      membership: oldMembership
    }
  }
```

新增方法（放在 `getState` 之前）：

```typescript
  getMembership(): MembershipCache | null {
    return this.cache?.membership || null
  }

  setMembership(data: Partial<MembershipCache>): void {
    if (!this.cache) return
    this.cache.membership = { ...(this.cache.membership || {}), ...data } as MembershipCache
  }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add services/entitlement.service.ts test/entitlement-membership.test.ts
git commit -m "feat(entitlement): 加 MembershipCache 接口与 get/setMembership 方法，init 保留旧 membership"
```

---

## Task 2: EntitlementService — updateRemainingQuota

**Files:**
- Modify: `services/entitlement.service.ts`（加 `updateRemainingQuota`）
- Test: `test/entitlement-membership.test.ts`（追加用例）

**Interfaces:**
- Produces: `updateRemainingQuota(n: number): void`
- Consumes: Task 1 的 `setMembership`

- [ ] **Step 1: 写失败测试 — updateRemainingQuota**

在 `test/entitlement-membership.test.ts` 追加：

```typescript
  it('updateRemainingQuota 更新 remainingQuota 字段', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ level: 'standard', membershipType: 1, remainingQuota: 10 })
    svc.updateRemainingQuota(9)
    expect(svc.getMembership()?.remainingQuota).toBe(9)
  })

  it('updateRemainingQuota 在 membership 为 null 时不报错', () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    expect(() => svc.updateRemainingQuota(9)).not.toThrow()
    expect(svc.getMembership()).toBeNull()
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: FAIL — `svc.updateRemainingQuota is not a function`

- [ ] **Step 3: 最小实现**

在 `setMembership` 之后加：

```typescript
  updateRemainingQuota(remaining: number): void {
    if (!this.cache?.membership) return
    this.cache.membership.remainingQuota = remaining
  }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add services/entitlement.service.ts test/entitlement-membership.test.ts
git commit -m "feat(entitlement): 加 updateRemainingQuota 方法"
```

---

## Task 3: EntitlementService — checkQuota 成功写 cache

**Files:**
- Modify: `services/entitlement.service.ts:36-58`（checkQuota 成功分支）
- Test: `test/entitlement-membership.test.ts`（追加用例）

**Interfaces:**
- Consumes: Task 1 `setMembership`，checkMembership 云函数返回结构
- Produces: checkQuota 副作用 — cache.membership 被全量更新

checkQuota 成功时 checkMembership 返回字段映射：
```
res.active_membership_level   → level
res.membership_type            → membershipType
res.standard_expire_date       → standardExpireDate
res.max_expire_date            → maxExpireDate
res.daily_quota                → dailyQuota
res.remaining_quota            → remainingQuota
res.custom_role_limit          → customRoleLimit
res.custom_role_count          → customRoleCount
res.custom_voice_quota         → customVoiceQuota
expireDate: 优先 max_expire_date，其次 standard_expire_date，截 T 前部分
```

- [ ] **Step 1: 写失败测试 — checkQuota 成功后 cache 被全量写入**

追加到 `test/entitlement-membership.test.ts`：

```typescript
import { vi } from 'vitest'

describe('EntitlementService checkQuota 写 membership cache', () => {
  let svc: EntitlementService
  beforeEach(() => { svc = new EntitlementService() })

  it('checkQuota 成功后 getMembership 返回全量字段', async () => {
    svc.init({ token: 't1', expires_timestamp: 9999 })
    const fakeRes = {
      code: 0, allowed: true,
      active_membership_level: 'standard', membership_type: 1,
      standard_expire_date: '2026-12-14T16:45:31.839Z',
      max_expire_date: null,
      daily_quota: 10000, remaining_quota: 9998,
      custom_role_limit: 5, custom_role_count: 1,
      custom_voice_quota: { period: 'monthly', limit: 80, remaining: 77 }
    }
    vi.mock('../utils/cloud-recovery.js', () => ({
      callWithRecovery: async () => ({ result: fakeRes })
    }))
    const { EntitlementService } = await import('../services/entitlement.service')
    const svc2 = new EntitlementService()
    svc2.init({ token: 't1', expires_timestamp: 9999 })
    await svc2.checkQuota('openid_x', 't1')
    const m = svc2.getMembership()
    expect(m).not.toBeNull()
    expect(m!.level).toBe('standard')
    expect(m!.membershipType).toBe(1)
    expect(m!.remainingQuota).toBe(9998)
    expect(m!.customRoleCount).toBe(1)
    expect(m!.customVoiceQuota).toEqual({ period: 'monthly', limit: 80, remaining: 77 })
    vi.resetAllMocks()
  })
})
```

注：因 `cloud-recovery` 是 ESM import，`vi.mock` 需在模块顶层；上面写法用动态 import + vi.mock 在 describe 内，若 vitest hoist 报错，改为文件顶部 `vi.mock('../utils/cloud-recovery.js', () => ({ callWithRecovery: vi.fn() }))` 然后在测试里 `const { callWithRecovery } = await import('../utils/cloud-recovery.js')` + `vi.mocked(callWithRecovery).mockResolvedValue({ result: fakeRes })`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: FAIL — `m` 为 null（checkQuota 还没写 cache）

- [ ] **Step 3: 实现 — checkQuota 成功分支调 setMembership**

修改 `services/entitlement.service.ts` 的 `checkQuota`，在 `if (res?.code === 0)` 分支 `return` 之前加：

```typescript
      if (res?.code === 0) {
        this.setMembership({
          level: res.active_membership_level || 'none',
          membershipType: res.membership_type || 0,
          expireDate: (res.max_expire_date || res.standard_expire_date || '').split('T')[0] || null,
          standardExpireDate: res.standard_expire_date || null,
          maxExpireDate: res.max_expire_date || null,
          dailyQuota: res.daily_quota || 0,
          remainingQuota: res.remaining_quota || 0,
          customRoleLimit: res.custom_role_limit || 0,
          customRoleCount: res.custom_role_count || 0,
          customVoiceQuota: res.custom_voice_quota || null
        })
        return { allowed: res.allowed, reason: res.reason }
      }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add services/entitlement.service.ts test/entitlement-membership.test.ts
git commit -m "feat(entitlement): checkQuota 成功后写 membership cache 全量字段"
```

---

## Task 4: EntitlementService — consumeQuota 成功写 remaining

**Files:**
- Modify: `services/entitlement.service.ts:76-80`（consumeQuota 成功分支）
- Test: `test/entitlement-membership.test.ts`（追加用例）

**Interfaces:**
- Consumes: Task 2 `updateRemainingQuota`
- Produces: consumeQuota 副作用 — cache.membership.remainingQuota 更新

- [ ] **Step 1: 写失败测试 — consumeQuota 成功后 remaining 更新**

追加到 `test/entitlement-membership.test.ts` 的第二个 describe 内：

```typescript
  it('consumeQuota 成功后 cache.remainingQuota 更新为返回值', async () => {
    vi.mock('../utils/cloud-recovery.js', () => ({
      callWithRecovery: async () => ({ result: { code: 0, remaining_quota: 7 } })
    }))
    const { EntitlementService } = await import('../services/entitlement.service')
    const svc = new EntitlementService()
    svc.init({ token: 't1', expires_timestamp: 9999 })
    svc.setMembership({ level: 'standard', membershipType: 1, remainingQuota: 8 })
    ;(global as any).wx = { getStorageSync: () => 'openid_x' }
    await svc.consumeQuota('story_1', 'prompt')
    expect(svc.getMembership()?.remainingQuota).toBe(7)
    delete (global as any).wx
    vi.resetAllMocks()
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: FAIL — remainingQuota 仍为 8

- [ ] **Step 3: 实现 — consumeQuota 成功分支调 updateRemainingQuota**

修改 `services/entitlement.service.ts` 的 `consumeQuota`，在 `if (res?.code === 0)` 分支 return 之前加：

```typescript
      if (res?.code === 0) {
        this.updateRemainingQuota(res.remaining_quota)
        logger.info('Entitlement', 'consumeQuota ok', { storyId, remaining: res.remaining_quota })
        return { remaining: res.remaining_quota, success: true }
      }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/entitlement-membership.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add services/entitlement.service.ts test/entitlement-membership.test.ts
git commit -m "feat(entitlement): consumeQuota 成功后更新 cache.remainingQuota"
```

---

## Task 5: 设置页 — loadMembershipInfo 先显缓存 + onShow 去重

**Files:**
- Modify: `pages/settings/settings.js:42-87`（onLoad/onShow/loadMembershipInfo）
- Test: 无单元测试（Page 逻辑，依赖小程序运行时；人工验证 + 现有 settings.test.js 冒烟）

**Interfaces:**
- Consumes: Task 1 `getMembership`，Task 3 `_refreshMembershipFromCloud` 写 cache
- Produces: 设置页首帧秒显（有缓存时），onShow 首次跳过

- [ ] **Step 1: 修改 onLoad 加首次标志**

`pages/settings/settings.js` onLoad：

```javascript
  onLoad() {
    this._isFirstShow = true
    try {
      this.loadSettings()
      this.loadMembershipInfo()
      this.loadRoleSettings()
      this.loadCustomRoles()
      this.loadMyShares()
      this.setData({ showFadeOut: true })
    } catch (e) {
      logger.error('Settings', 'onLoad error', e)
    }
  },
```

- [ ] **Step 2: 修改 onShow 首次跳过**

```javascript
  onShow() {
    if (this._isFirstShow) {
      this._isFirstShow = false
      return
    }
    this.loadMembershipInfo()
    this.loadCustomRoles()
  },
```

- [ ] **Step 3: 修改 loadMembershipInfo 先显缓存再异步刷新**

```javascript
  loadMembershipInfo() {
    const app = getApp()
    const cached = app && app.entitlement && app.entitlement.getMembership()
    if (cached) {
      this.setData({
        membershipType: cached.membershipType,
        membershipLevel: cached.level,
        expireDate: cached.expireDate,
        showFadeOut: cached.membershipType === 1 && !!cached.expireDate,
        isVip: cached.membershipType === 1 && !!cached.expireDate,
        customRoleLimit: cached.customRoleLimit,
        customRoleCount: cached.customRoleCount,
        customVoiceQuotaText: this._buildCustomVoiceQuotaText(cached.customVoiceQuota)
      })
    }
    const authData = wx.getStorageSync('auth_data')
    if (!authData) {
      logger.warn('Settings', 'loadMembershipInfo no authData')
      return
    }
    if (!cached) {
      const membership = authData.membership || {}
      this.setData({
        membershipType: membership.membership_type || 0,
        membershipLevel: membership.active_membership_level || 'none',
        expireDate: this._getExpireDate(membership),
        showFadeOut: membership.membership_type === 1 && !!this._getExpireDate(membership),
        isVip: membership.membership_type === 1 && !!this._getExpireDate(membership)
      })
    }
    this._refreshMembershipFromCloud()
  },
```

- [ ] **Step 4: 修改 _refreshMembershipFromCloud 写 cache + diff**

```javascript
  async _refreshMembershipFromCloud() {
    const openid = wx.getStorageSync('openid')
    const authData = wx.getStorageSync('auth_data')
    const token = authData?.token
    if (!openid || !token) return

    try {
      const result = await wx.cloud.callFunction({
        name: 'checkMembership',
        data: { openid, token }
      })
      const res = result.result || {}
      if (res.code === 0) {
        const app = getApp()
        app && app.entitlement && app.entitlement.setMembership({
          level: res.active_membership_level || 'none',
          membershipType: res.membership_type || 0,
          expireDate: (res.max_expire_date || res.standard_expire_date || '').split('T')[0] || null,
          standardExpireDate: res.standard_expire_date || null,
          maxExpireDate: res.max_expire_date || null,
          dailyQuota: res.daily_quota || 0,
          remainingQuota: res.remaining_quota || 0,
          customRoleLimit: res.custom_role_limit || 5,
          customRoleCount: res.custom_role_count || 0,
          customVoiceQuota: res.custom_voice_quota || null
        })
        const membershipType = res.membership_type || 0
        const membershipLevel = res.active_membership_level || 'none'
        let expireDateStr = null
        if (res.max_expire_date) {
          expireDateStr = res.max_expire_date.split('T')[0]
        } else if (res.standard_expire_date) {
          expireDateStr = res.standard_expire_date.split('T')[0]
        }
        const isVip = membershipType === 1 && !!expireDateStr

        this.setData({
          membershipType,
          membershipLevel,
          expireDate: expireDateStr,
          showFadeOut: isVip,
          isVip,
          customRoleLimit: res.custom_role_limit || 5,
          customRoleCount: res.custom_role_count || 0,
          customVoiceQuotaText: this._buildCustomVoiceQuotaText(res.custom_voice_quota)
        })

        authData.membership = {
          membership_type: res.membership_type,
          active_membership_level: res.active_membership_level,
          standard_expire_date: res.standard_expire_date,
          max_expire_date: res.max_expire_date
        }
        wx.setStorageSync('auth_data', authData)

        logger.info('Settings', 'refreshMembership done', {
          membershipLevel,
          membershipType,
          customRoleLimit: res.custom_role_limit,
          customRoleCount: res.custom_role_count,
          hasQuotaText: !!res.custom_voice_quota
        })
      }
    } catch (e) {
      logger.error('Settings', '_refreshMembershipFromCloud error', e)
    }
  },
```

- [ ] **Step 5: 运行全量测试确认无回归**

Run: `npx vitest run`
Expected: PASS（settings.test.js 是 UI 冒烟，不跑也不影响 vitest 单元测试）

- [ ] **Step 6: 提交**

```bash
git add pages/settings/settings.js
git commit -m "feat(settings): loadMembershipInfo 先显缓存秒开 + onShow 首次跳过去重"
```

---

## Task 6: 设置页 — 兑换码成功写 cache

**Files:**
- Modify: `pages/settings/settings.js:374-392`（redeem 成功分支）
- Test: 无（依赖云函数，人工验证）

**Interfaces:**
- Consumes: Task 1 `setMembership`

- [ ] **Step 1: 修改 redeem 成功分支加 cache 写入**

在 `if (res.code === 0)` 分支内，`authData.membership` 赋值之后加：

```javascript
        const app = getApp()
        app && app.entitlement && app.entitlement.setMembership({
          membershipType: 1,
          level: res.active_membership_level || 'standard',
          standardExpireDate: res.standard_expire_date || null,
          maxExpireDate: res.max_expire_date || null,
          expireDate: (res.max_expire_date || res.standard_expire_date || '').split('T')[0] || null
        })
```

- [ ] **Step 2: 运行全量测试**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 3: 提交**

```bash
git add pages/settings/settings.js
git commit -m "feat(settings): 兑换码成功后写 membership cache"
```

---

## Task 7: 首页 — 兑换码成功写 cache

**Files:**
- Modify: `pages/index/index.logic.ts:542-561`（onRedeemCode 成功分支）
- Test: 无（依赖小程序运行时）

**Interfaces:**
- Consumes: Task 1 `setMembership`，通过 `getApp().entitlement`

- [ ] **Step 1: 修改 onRedeemCode 成功分支**

在 `wx.setStorageSync('auth_data', authData)` 之后加：

```typescript
          const app = getApp() as any
          app?.entitlement?.setMembership({
            membershipType: 1,
            level: res.result?.active_membership_level || 'standard',
            expireDate: expireTime
          })
```

- [ ] **Step 2: 运行全量测试**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 3: 提交**

```bash
git add pages/index/index.logic.ts
git commit -m "feat(index): 首页兑换码成功后写 membership cache"
```

---

## Task 8: 回归验证 + 部署

**Files:**
- 无修改

- [ ] **Step 1: 全量测试**

Run: `npx vitest run`
Expected: 全部 PASS

- [ ] **Step 2: 人工验证（小程序模拟器）**

1. 冷启动 → 进设置页：首次无缓存，异步刷新后显示
2. 生成一个故事 → 进设置页：首帧显示缓存（remaining 已更新），异步刷新无闪烁
3. 兑换码成功 → 立即看到 level 升级，onShow 后 quota 刷新
4. 退出设置页再进：秒显缓存，异步刷新

- [ ] **Step 3: 部署 voice-manager（无需，本次未改云函数）**

本次只改前端，无云函数改动，无需部署。

- [ ] **Step 4: 最终提交（如有遗留）**

```bash
git status
git log --oneline -8
```

---

## Self-Review

### Spec coverage
- ✅ 缓存结构（MembershipCache）→ Task 1
- ✅ getMembership/setMembership → Task 1
- ✅ updateRemainingQuota → Task 2
- ✅ checkQuota 写 cache → Task 3
- ✅ consumeQuota 写 remaining → Task 4
- ✅ 设置页先显缓存 + onShow 去重 → Task 5
- ✅ 设置页 redeem 写 cache → Task 6
- ✅ 首页 redeem 写 cache → Task 7
- ✅ F1 兑换失效 → Task 6/7
- ✅ F2 consume 失效 → Task 4
- ✅ F3 token 刷新保留 → Task 1 init
- ✅ F4/F5 不处理，onShow 兜底 → Task 5 异步刷新

### Placeholder scan
- 无 TBD/TODO
- 每步都有完整代码

### Type consistency
- `MembershipCache` 字段名跨 Task 一致
- `setMembership`/`getMembership`/`updateRemainingQuota` 签名跨 Task 一致
- checkQuota 映射字段名与 checkMembership 云函数返回结构一致（已在 Task 3 列出映射表）
