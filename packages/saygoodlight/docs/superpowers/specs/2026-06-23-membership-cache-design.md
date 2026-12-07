# Membership 全局缓存设计

## 背景

设置页 `onLoad` + `onShow` 双触发，每次各打 3 个云函数（checkMembership / voice-manager listVoices / voice-manager listMyShares），首次进入重复 2 次云调用，体感迟钝 ~800ms-1s。

根因：
- 登录云函数 `getAuth` 不返回 membership，`auth_data.membership` 初始为空
- `loadMembershipInfo()` 不管缓存新旧，每次都调 `_refreshMembershipFromCloud()` 打 checkMembership
- onShow 与 onLoad 重复触发，云调用翻倍
- membership 信息零内存缓存，每次全量查 6 张表

## 目标

KISS：本地零计算，缓存只是服务端返回值的快照。设置页"先显示缓存，再异步刷新，变化才 setData"。

## 范围

仅缓存 membership 相关展示字段。customRoles / myShares 不缓存（用户确认：数据小、不重要，保持异步刷新）。

## 方案

扩展 `EntitlementService.cache`（app 级单例，播放页 checkQuota 和设置页都经它），新增 `membership` 字段。

### 缓存结构

```typescript
interface EntitlementCache {
  token: string
  tokenExpires: number
  membership: MembershipCache | null  // 新增
}

interface MembershipCache {
  level: string                // 'none' | 'standard' | 'max'
  membershipType: number       // 0 | 1
  expireDate: string | null
  standardExpireDate: string | null
  maxExpireDate: string | null
  dailyQuota: number
  remainingQuota: number
  customRoleLimit: number
  customRoleCount: number
  customVoiceQuota: object | null
}
```

### 数据流

```
刷新时机（3 个，都来自服务端返回，本地不计算）:
  T1 登录          → getAuth 不返回 membership → cache.membership = null
  T2 消耗额度后    → consumeQuota 返回 remaining_quota → updateRemainingQuota(remaining_quota)
  T3 播放页 checkQuota 成功 → checkMembership 返回全量 → setMembership(全量)

读取（1 个）:
  settings onShow  → getMembership() 直接 setData（null 则跳过）
                   → 异步 _refreshMembershipFromCloud → setMembership + diff → 变化才 setData

注：T3 在播放页录音前触发（fire-and-forget），设置页 onShow 的异步刷新也调 checkMembership，
两者都写 cache，后到者覆盖，都是服务端最新值，无冲突。
```

### API

```typescript
class EntitlementService {
  // 新增
  getMembership(): MembershipCache | null
  setMembership(data: Partial<MembershipCache>): void   // 全量/部分写入，合并旧值
  updateRemainingQuota(remaining: number): void          // consumeQuota 后调用
  invalidateMembership(): void                           // 置 null（预留，当前不用）
}
```

### 失效处理

| # | 场景 | 触发点 | 处理 |
|---|------|--------|------|
| F1 | 兑换码成功 | settings.js / index.logic.ts redeem 成功 | `setMembership(兑换响应)` — level/expireDate/type 立即更新；customRoleCount/quota 仍旧值，onShow 异步刷新纠正 |
| F2 | consumeQuota 返回 | entitlement.consumeQuota 成功 | `updateRemainingQuota(res.remaining_quota)` |
| F3 | token 刷新 | entitlement.refreshCache → init | `init` 保留旧 membership（`{...this.cache, token, tokenExpires}`） |
| F4 | 会员自然过期 | 跨天打开 | 不本地检查，首帧闪"会员"，onShow 异步刷新纠正（已确认接受） |
| F5 | 多端不一致 | 另一设备兑换 | 不特殊处理，onShow 异步刷新兜底 |

### 关键约束

- **无 TTL**：设置页每次 onShow 都异步刷新，TTL 只增复杂度
- **无本地计算**：remaining 等所有字段都来自服务端返回，本地不加减
- **onShow 去重**：onLoad 已触发的刷新，onShow 首次跳过（`_isFirstShow` 标志）

## 改动点

### 1. `services/entitlement.service.ts`

- `EntitlementCache` 接口加 `membership` 字段
- 新增 `MembershipCache` 接口
- `init(authData)`: 保留旧 membership（`{ ...this.cache, token, tokenExpires }`；首次 init 时 cache 为 null，membership 初始 null）
- 新增 `getMembership()` / `setMembership()` / `updateRemainingQuota()`
  - `setMembership(data)`: `this.cache.membership = { ...(this.cache.membership || {}), ...data }`（null 时以入参建新对象）
  - `updateRemainingQuota(n)`: 仅当 `this.cache.membership` 非 null 时更新 remainingQuota 字段
- `checkQuota()`: 成功后调 `setMembership(res 全量)`
- `consumeQuota()`: 成功后调 `updateRemainingQuota(res.remaining_quota)`

### 2. `pages/settings/settings.js`

- `onLoad`: 不变（仍调 loadMembershipInfo，但 loadMembershipInfo 先读缓存）
- `loadMembershipInfo()`: 先 `entitlement.getMembership()` 立即 setData（null 跳过），再异步 `_refreshMembershipFromCloud`
- `onShow`: 加 `_isFirstShow` 标志，首次跳过（onLoad 已触发）
- `_refreshMembershipFromCloud()`: 成功后写回 cache（`entitlement.setMembership`），diff 后才 setData

### 3. `pages/settings/settings.js` redeem 成功分支

- 兑换成功后额外调 `entitlement.setMembership(兑换响应字段)`

### 4. `pages/index/index.logic.ts` redeem 成功分支

- 兑换成功后额外调 `entitlement.setMembership(兑换响应字段)`

## 风险

| # | 风险 | 严重度 | 缓解 |
|---|------|--------|------|
| R1 | 兑换后 level 升级但 quota 旧值 | 🟢 低 | onShow 异步刷新纠正 |
| R2 | 跨天过期首帧闪"会员" | 🟢 低 | 已确认接受 |
| R3 | consumeQuota 失败 remaining 偏高 | 🟢 低 | onShow 兜底 |
| R4 | checkQuota 与 onShow 竞态写 cache | 🟢 低 | 都是服务端最新值，覆盖无害 |
| R5 | 首次进设置页无缓存 | 🟡 中 | 等异步返回 ~600ms，可接受 |
| R6 | consumeQuota 响应结构变化 | 🟢 低 | onShow 兜底 |

## 不改动

- customRoles / myShares 仍每次异步拉
- consumeQuota / checkMembership 云函数逻辑不动
- auth_data storage 写入逻辑不动（cache 是内存快照，storage 是持久化兜底）
