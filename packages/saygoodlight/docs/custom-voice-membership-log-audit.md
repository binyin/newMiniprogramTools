# 自定义音色 & 会员业务 日志完整度审计报告

> 审计依据：`log-std.md`（结构化上下文日志、错误必带上下文、INFO/WARN/ERROR 分级、关键业务函数入参/返回 debug、禁止静默吞异常）
> 审计范围：自定义音色（voice-manager 云函数 + custom-voice.service.ts + settings.js 相关）、会员（checkMembership + redeemCode + entitlement.service.ts + session-manager 相关）
> 审计时间：2026-06-23

## 0. 审计结论速览

| 严重度 | 问题数 | 说明 |
|---|---|---|
| 🔴 高 | 5 | 关键业务成功路径无日志、用户被阻止操作无日志、错误对象不完整 |
| 🟡 中 | 11 | 关键业务函数缺入参/返回 debug、缺 start 日志 |
| 🟢 低 | 6 | 配置加载成功无 debug、边界分支无日志 |

**核心结论**：DEBUG 日志不全，**关键业务的入参/返回在多数函数里无法从日志还原**。本次"配额不一致"bug 之所以难定位，直接原因就是 `checkMembership.getCustomRoleCount` 和 `settings._refreshMembershipFromCloud` 成功路径都无日志，无法看到 `custom_role_count` 的实际值。

---

## 1. 云函数 `voice-manager/index.js`

### 1.1 `main` 入口（575-638）✅ 基本合格
- `start` info ✅ `{action, openid}`
- 各 missing params warn ✅ 带.hasXxx 标识
- token invalid warn ✅
- main error error ✅ 带 stack

**缺**：各 case 分发点无 debug（可由 start 的 action 推断，可接受）

### 1.2 `checkQuota`（149-186）🟡
- ✅ 成功 debug `checkQuota result` `{openid, level, current, remaining, limit}`
- ✅ user not found warn `{openid}`
- ✅ 失败 error 带 stack
- ❌ **缺 start 入参 debug**（看不到调用时机）

### 1.3 `checkConsent`（191-212）🟡
- ✅ 成功 debug `checkConsent result`
- ✅ 失败 error
- ❌ **缺 start 入参 debug**

### 1.4 `recordConsent`（217-254）🟡
- ✅ created info / already exists debug
- ✅ 失败 error
- ❌ **缺 start 入参 debug**

### 1.5 `uploadVoice`（259-352）✅ 合格
- ✅ calling API debug 完整 `{openid, displayName, customName, model, audioLength, hasDataUriPrefix}`
- ✅ 各失败分支 warn/error 带 openid+name+customName
- ✅ success info `{openid, name, customName, voiceUri}`
- ✅ 审计日志写入失败 warn
- 🟡 缺 start debug（但 calling API debug 已覆盖关键入参）

### 1.6 `listVoices`（357-379）🟡
- ✅ 成功 debug `{openid, count}`
- ✅ 失败 error
- ❌ **缺 start 入参 debug**

### 1.7 `consumeVoiceQuota`（388-452）✅ 合格但缺 start
- ✅ 各分支 info 完整：shared/bonus/limit0/exhausted/success
- ✅ success info `{openid, storyId, roleId, newUsed, remaining, limit, period, level}`
- ✅ 失败 error
- ❌ **缺 start 入参 debug**（看不到 storyId/roleId/isSharedVoice）

### 1.8 `deleteVoice`（486-543）🟡
- ✅ not found warn / API error warn / success info
- ✅ 失败 error
- ❌ **缺 start 入参 debug**（看不到 voiceId）

### 1.9 `listMyShares`（458-481）🟡
- ✅ 成功 info 完整 `{openid, count, skip, limit}`
- ✅ 失败 error
- ❌ **缺 start 入参 debug**（看不到 skip/limit）

---

## 2. 云函数 `checkMembership/index.js`

### 2.1 `main`（255-303）🟡
- ✅ start info `{openid}`
- ✅ invalid params error / token invalid warn
- ❌ **user not found 分支无日志**（直接 createDefaultUser 后 return，无 info/warn 标记这个异常但可恢复的路径）
- ✅ error error

### 2.2 `validateToken`（154-182）✅
- ✅ token record found info 详细 `{openid, hasToken, tokenMatch, is_active, expires, now, isExpired}`
- ✅ no token record warn

### 2.3 `getCustomRoleCount`（243-253）🔴 **本次 bug 元凶之一**
- ✅ 失败 error
- ❌ **成功路径无 debug 日志** — 返回的 count 值完全不可见
- ❌ **缺入参 debug**（openid）
- **影响**：本次 bug 中 `custom_role_count` 因 `is_active` 过滤缺失而虚高，但日志里看不到这个值，无法定位

### 2.4 `getCustomVoiceQuotaRemaining`（114-130）✅
- ✅ debug `{openid, level, used, remaining, limit, periodKey}`

### 2.5 `loadCustomVoiceQuotaConfig` / `loadCustomRoleLimit`（86-109, 305-316）🟢
- ✅ 失败 warn
- ❌ 成功路径无 debug（看不到实际加载到的 limit 值）

### 2.6 `checkDailyQuota`（318-371）🟡
- ✅ quota exhausted info / quota available info `{openid, remaining, membershipLevel, customVoiceRemaining}`
- ✅ error error
- ❌ **缺 start 入参 debug**
- ❌ **返回前无 debug 完整返回值**（含 custom_role_limit/custom_role_count/custom_voice_quota）← 关键业务返回值不可见

---

## 3. 云函数 `redeemCode/index.js`

### 3.1 `main`（230-469）🟡
- ✅ start info `{code 前缀, openid, ip}`
- ✅ invalid check digit warn / token invalid warn
- ✅ success info / error error
- ❌ **invalid params error 无 context**（`cloudLogger.error('Redeem', 'invalid params')` 缺 code/openid 标识）— 违反"错误必带上下文"
- ❌ **限流分支无运行日志**（仅写审计日志 `recordAuditLog`，无 cloudLogger.warn）— 违反"禁止静默退出"
- ❌ **transaction 内 rollback 各分支无日志**（码不存在/已使用/已过期靠 throw，外层 catch 记录）— 关键分支无 debug

### 3.2 `checkRedeemRateLimit`（90-163）🔴
- ❌ **无 start debug**
- ❌ **各分支（locked/达到上限/normal）无 debug/info 日志** — 限流决策过程不可见
- ❌ **error 用 `err.message` 而非 `err` 对象**：`cloudLogger.error('Redeem', 'checkRedeemRateLimit error', err.message)` — 违反"错误必带原始错误对象 + stack"

### 3.3 `recordAuditLog`（165-185）🟡
- ✅ 成功 info
- ❌ **error 用 `err.message` 而非 `err` 对象** — 同上

### 3.4 `membership_history` 写入失败（423-425）🟡
- ❌ **error 用 `historyErr.message` 而非 `historyErr` 对象** — 同上

---

## 4. `services/entitlement.service.ts`

### 4.1 `checkQuota`（36-57）🟡
- ✅ response info 详细 `{code, error, allowed, openid 前缀, hasToken, tokenPrefix}`
- ✅ failed error / error error
- ❌ **缺 start debug**（看不到入参 openid）

### 4.2 `consumeQuota`（59-85）🔴
- ✅ cache not initialized error / missing credentials error
- ❌ **成功路径无 info 日志**（返回 `{remaining, success:true}` 无任何记录）— 与 `consumeCustomVoiceQuota` 不一致
- ❌ **缺 start debug**
- ✅ failed/error error

### 4.3 `consumeCustomVoiceQuota`（128-171）🟡
- ✅ cache not initialized error / missing credentials error
- ✅ 成功 info 完整 `{storyId, roleId, allowed, remaining, limit, period, level}`
- ✅ failed/error error
- ❌ **缺 start debug**（看不到入参 storyId/roleId）

---

## 5. `services/custom-voice.service.ts` ✅ 基本合格

### 5.1 `loadCustomVoices`（19-52）
- ✅ not logged in warn / start debug / success debug / biz failed warn / error error
- 🟡 `start debug` 是 debug 级，模拟器会打印 ✅

### 5.2 `checkCustomVoiceQuota`（57-100）✅
- ✅ start debug / success debug / not logged in warn / biz failed warn / error error

### 5.3 `uploadCustomVoice`（105-146）✅
- ✅ start info / success info / 各失败分支 warn/error

### 5.4 `deleteCustomVoice`（151-188）✅
- ✅ start info / success info / 各失败分支 warn/error

### 5.5 `getVoiceUriByRoleId`（193-210）✅
- ✅ not custom debug / result debug / error error

---

## 6. `pages/settings/settings.js`

### 6.1 `loadMyShares`（55-82）✅
- ✅ not logged in warn / start info / success info / biz failed warn / error error

### 6.2 `loadMembershipInfo`（111-132）🟡
- ❌ **`authData` 不存在时直接 return，无 warn 日志** — 静默退出
- ❌ 无 try-catch（`_getExpireDate` 抛错会冒泡到 onLoad 的 catch）

### 6.3 `_refreshMembershipFromCloud`（150-198）🔴 **本次 bug 元凶之二**
- ❌ **无 start debug**
- ❌ **成功路径无 info/debug 日志** — `customRoleLimit`/`customRoleCount`/`customVoiceQuotaText` setData 后无日志记录返回值
- ✅ error error
- **影响**：UI 显示的"剩余 N 个"数字来源不可见，无法从日志确认是云端返回错还是前端解析错

### 6.4 `loadCustomRoles`（200-214）✅
- ✅ start debug / success debug / error error

### 6.5 `onShowAddRoleModal`（422-432）🔴
- ❌ **被限流阻止时只 showToast，无 warn 日志** — 违反"用户操作必须有日志"
- ❌ **整函数无日志**（无 start、无阻止记录 `{customRoleCount, customRoleLimit}`）
- **影响**：用户被阻止新建，日志里完全看不到

### 6.6 `onSubmitNewRole` / `onDeleteCustomRole` / `onRoleSelect` ✅ 合格
- 均有 start info / success info / failed warn / error error

---

## 7. `services/session-manager.ts`

### 7.1 `_resolveCustomVoiceRoleId`（515-536）🟡
- ✅ NoEntitlement warn / Exhausted warn / ConsumeError error
- ❌ **成功路径无 info**（`return selectedRoleId` 无日志）— 与 `consumeCustomVoiceQuota ok` 日志可联动，可接受

### 7.2 `applyVoiceConfig`（491-508）✅
- ✅ setStorage failed error / NoActiveSession info / ApplyVoiceConfig info / player failed error

### 7.3 `resolveVoiceConfig`（539-554）✅
- ✅ VoiceConfig_Custom info / CustomNotFound_Fallback warn

---

## 8. 问题清单（按优先级）

### 🔴 高优先级（必须补，影响排查）

| # | 位置 | 问题 | 建议补日志 |
|---|---|---|---|
| H1 | `checkMembership/index.js:243` `getCustomRoleCount` | 成功无日志，count 值不可见 | 成功后 `debug('Member','getCustomRoleCount result',{openid, count})` |
| H2 | `settings.js:150` `_refreshMembershipFromCloud` | 成功无日志，UI 配额数字来源不可见 | setData 后 `info('Settings','refreshMembership done',{customRoleLimit, customRoleCount, customVoiceQuotaText, level})` |
| H3 | `settings.js:422` `onShowAddRoleModal` | 被阻止时无日志 | 阻止分支 `warn('Settings','onShowAddRoleModal blocked',{customRoleCount, customRoleLimit})`；进入分支 `debug('Settings','onShowAddRoleModal proceed',{customRoleCount, customRoleLimit})` |
| H4 | `redeemCode/index.js:261,267` 限流分支 | 仅审计日志，无运行日志 | 限流触发时 `warn('Redeem','rate limited',{type, ip/openid, remaining})` |
| H5 | `redeemCode/index.js:160,183,424` 三处 error | 用 `err.message` 而非 `err` 对象 | 改为传 `err` 对象，保留 stack |

### 🟡 中优先级（补全入参/返回 debug）

| # | 位置 | 问题 |
|---|---|---|
| M1 | `voice-manager` checkQuota/checkConsent/recordConsent/listVoices/deleteVoice/listMyShares/consumeVoiceQuota | 缺 start 入参 debug |
| M2 | `checkMembership` main/checkDailyQuota | 缺 start debug，缺返回 debug |
| M3 | `entitlement.service` checkQuota/consumeQuota/consumeCustomVoiceQuota | 缺 start debug |
| M4 | `entitlement.service:59` `consumeQuota` | 成功路径无 info（与 consumeCustomVoiceQuota 不一致） |
| M5 | `checkMembership:280` user not found 分支 | 无 info/warn 日志 |
| M6 | `settings.js:111` `loadMembershipInfo` | authData 不存在静默 return，无 warn |
| M7 | `redeemCode:239` invalid params error | 无 context（缺 code/openid 标识） |
| M8 | `redeemCode:272` transaction 内 rollback 分支 | 码不存在/已使用/已过期无 debug/warn |
| M9 | `session-manager:524` `_resolveCustomVoiceRoleId` 成功 | 无 info（可接受，但建议补 debug） |
| M10 | `checkMembership:318` `checkDailyQuota` | 返回前无 debug 完整返回值 |
| M11 | `redeemCode:90` `checkRedeemRateLimit` | 各限流分支无 debug，决策过程不可见 |

### 🟢 低优先级

| # | 位置 | 问题 |
|---|---|---|
| L1 | `checkMembership:86,305` `loadCustomVoiceQuotaConfig`/`loadCustomRoleLimit` | 成功无 debug（看不到加载到的 limit） |
| L2 | `voice-manager:575` main 各 case | 无分发 debug（可由 start action 推断） |

---

## 9. 日志等级使用一致性

| 函数 | 成功路径等级 | 是否一致 |
|---|---|---|
| voice-manager.uploadVoice | info | ✅ |
| voice-manager.consumeVoiceQuota | info | ✅ |
| voice-manager.listMyShares | info | ✅ |
| voice-manager.deleteVoice | info | ✅ |
| voice-manager.checkQuota | debug | 🟡 查询类用 debug 合理 |
| voice-manager.listVoices | debug | 🟡 同上 |
| entitlement.consumeCustomVoiceQuota | info | ✅ |
| **entitlement.consumeQuota** | **无** | 🔴 不一致 |
| custom-voice.service.uploadCustomVoice | info | ✅ |
| custom-voice.service.loadCustomVoices | debug | 🟡 查询类合理 |
| settings.loadMyShares | info | ✅ |
| **settings._refreshMembershipFromCloud** | **无** | 🔴 不一致 |

**结论**：写操作成功用 info，查询操作成功用 debug 是合理约定。但 `consumeQuota` 和 `_refreshMembershipFromCloud` 是关键写/状态同步操作，成功路径必须有日志。

---

## 10. 修复建议（最小改动，覆盖 🔴 高优先级）

### H1 `checkMembership/index.js:243`
```js
async function getCustomRoleCount(db, openid) {
  try {
    const result = await db.collection('custom_voice_roles').where({
      _openid: openid
    }).count()
    const count = result.total || 0
    cloudLogger.debug('Member', 'getCustomRoleCount result', { openid, count })
    return count
  } catch (err) {
    cloudLogger.error('Member', 'getCustomRoleCount error', err)
    return 0
  }
}
```

### H2 `settings.js:185` 后补
```js
logger.info('Settings', 'refreshMembership done', {
  membershipLevel, customRoleLimit: res.custom_role_limit,
  customRoleCount: res.custom_role_count, hasQuotaText: !!res.custom_voice_quota
})
```

### H3 `settings.js:422`
```js
onShowAddRoleModal() {
  const { customRoleLimit, customRoleCount } = this.data
  if (customRoleCount >= customRoleLimit) {
    logger.warn('Settings', 'onShowAddRoleModal blocked', { customRoleCount, customRoleLimit })
    wx.showToast({ title: `最多添加${customRoleLimit}个角色`, icon: 'none' })
    return
  }
  logger.debug('Settings', 'onShowAddRoleModal proceed', { customRoleCount, customRoleLimit })
  this.onShowConsentModal()
}
```

### H4 `redeemCode/index.js:261,267`
```js
if (!ipLimit.allowed) {
  cloudLogger.warn('Redeem', 'ip rate limited', { ip: clientIp, remaining: ipLimit.remaining })
  await recordAuditLog(...)
  return ...
}
```

### H5 `redeemCode/index.js` 三处 error
```js
// 160
cloudLogger.error('Redeem', 'checkRedeemRateLimit error', err)  // 而非 err.message
// 183
cloudLogger.error('Audit', 'recordAuditLog error', err)         // 而非 err.message
// 424
cloudLogger.error('Redeem', 'record membership history error', historyErr)  // 而非 historyErr.message
```

---

## 11. 验证方法

补日志后，用本次 bug 的 openid `oWK9j3cRlgAexr-LDkOxU9p97ey4` 复现：

1. 进入设置页 → 看 `refreshMembership done` 日志里的 `customRoleCount` 与 `custom_role_limit`
2. 对照 `loadCustomRoles success` 的 `count`（需临时调 INFO 或看 console.debug）
3. 点击"添加自定义角色" → 看 `onShowAddRoleModal blocked` 或 `proceed` 日志
4. 若 `customRoleCount` > `loadCustomRoles count`，即确认 `getCustomRoleCount` 口径错误（`is_active` 过滤缺失，见 `docs/custom-voice-quota-audit.md`）

补全 H1-H5 后，此类 bug 从日志即可定位，无需数据库直查。
