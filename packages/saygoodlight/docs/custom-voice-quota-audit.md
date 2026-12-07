# 自定义音色配额不一致问题：数据结构与审计方法

## 问题现象

设置页"添加自定义角色"按钮显示 `剩余{{customRoleLimit - customRoleCount}}个`，用户实际看到列表中只有 1 个自定义音色，但剩余显示为 0，且点击按钮被阻止新建，提示"最多添加 N 个角色"。

错误日志特征（取自现场）：

```
[Settings] [loadMyShares success] | {"count":0}      # 我的分享记录（与角色配额无关，正常为0）
[Entitlement] [consumeCustomVoiceQuota ok] | {"roleId":"custom_xxx",...,"remaining":77,"limit":80,"period":"monthly","level":"standard"}
```

> 注意：`loadMyShares` 是"我的分享卡"列表，不是自定义音色列表，`count:0` 属正常。自定义音色列表加载走 `loadCustomRoles`（DEBUG 级日志，默认不打印）。

---

## 一、数据结构说明

### 1.1 集合 `custom_voice_roles`（核心，bug 所在）

| 字段 | 类型 | 说明 |
|---|---|---|
| `_id` | string | 记录ID，前端用作 `roleId`（拼前缀 `custom_` 后即 roleId） |
| `_openid` | string | 用户 openid |
| `name` | string | 显示名（用户输入原值，用于列表展示和删除确认） |
| `custom_name` | string | 硅基流动 customName，格式 `<openid前缀>_<name的MD5前6>` |
| `siliconflow_uri` | string | 硅基流动音色 URI（TTS 调用用） |
| `preview_text` | string | 录音时朗读的文本 |
| `created_at` | Date | 创建时间 |
| `is_active` | boolean | **是否有效**。`true`=有效，`false`=已软删除 |
| `deleted_at` | Date | 软删除时间，仅 `is_active=false` 时有值 |
| `consent` | boolean | 是否同意声纹使用（合规字段，恒为 true） |

**特殊记录**：`recordConsent`（`voice-manager/index.js:217`）会创建一条 `name='__consent_record__'`、`custom_name=''`、`siliconflow_uri=''`、`preview_text=''`、`is_active=true` 的记录，仅用于标记用户声纹同意状态。这条记录**目前未被 `listVoices` 过滤**，是次级 bug。

### 1.2 集合 `system_config`

| key | 默认值 | 说明 |
|---|---|---|
| `custom_role_limit` | 5 | 每用户可创建自定义角色上限（所有用户统一） |
| `custom_voice_quota_none_daily` | 2 | 无会员每日播放配额 |
| `custom_voice_quota_standard_monthly` | 80 | 标准版每月播放配额 |
| `custom_voice_quota_max_monthly` | 200 | MAX 版每月播放配额 |

读取位置：`checkMembership/index.js:305` 和 `voice-manager/index.js:64`，均有 `val > 0` 校验和默认值兜底。

### 1.3 集合 `users`（与自定义音色相关字段）

```js
{
  _openid: string,
  membership_type: 0 | 1,                 // 兼容旧接口
  standard_membership: { expire_date, is_active },
  max_membership: { expire_date, is_active },
  active_membership_level: 'none' | 'standard' | 'max',
  custom_voice_usage: {                   // 播放配额用量（与角色数量配额无关）
    daily:   { period_key: 'YYYY-MM-DD', used: number },
    monthly: { period_key: 'YYYY-MM',    used: number }
  },
  share_bonus_remaining: number           // 分享奖励余额（播放配额优先扣减）
}
```

> ⚠️ `custom_voice_usage` 是**播放次数配额**（每月80次），不是**角色数量配额**（每用户5个）。两者别混淆。

### 1.4 集合 `voice_audit_logs`（审计日志）

由 `writeAuditLog`（`voice-manager/index.js:548`）写入：

```js
{
  _openid: string,
  action: 'uploadVoice' | 'deleteVoice',
  voice_name: string,
  voice_uri: string,
  result: 'success',
  created_at: Date
}
```

### 1.5 集合 `share_records`（与本次 bug 无关，列此以区分）

`loadMyShares` 查的是这个集合，记录用户分享出去的分享卡，不是音色角色。

---

## 二、计算方法（两套口径，正是 bug 根源）

### 2.1 列表显示口径（正确）

入口：`pages/settings/settings.js:200` `loadCustomRoles()` → `services/custom-voice.service.ts:19` `loadCustomVoices()` → 云函数 `voice-manager` action=`listVoices`（`voice-manager/index.js:357`）

```
查询：custom_voice_roles.where({ _openid, is_active: true }).orderBy('created_at', 'desc')
返回：所有 is_active=true 的记录（含 __consent_record__ 特殊记录，未过滤 name）
```

### 2.2 配额计数口径（错误，bug 所在）

入口：`pages/settings/settings.js:150` `_refreshMembershipFromCloud()` → 云函数 `checkMembership` → `getCustomRoleCount`（`checkMembership/index.js:243`）

```
查询：custom_voice_roles.where({ _openid }).count()    ❌ 缺少 is_active: true 过滤
返回：全部记录数（含已软删除的 is_active=false 记录）
```

对比 `voice-manager` 的 `checkQuota`（`voice-manager/index.js:164`），它**正确地加了过滤**：

```
查询：custom_voice_roles.where({ _openid, is_active: true }).count()   ✅
```

但设置页 `customRoleCount` 取自 `checkMembership`，没用 `voice-manager.checkQuota`。

### 2.3 前端判断逻辑

`pages/settings/settings.wxml:94`：

```html
<text class="quota-text">剩余{{customRoleLimit - customRoleCount}}个</text>
```

`pages/settings/settings.js:422`：

```js
onShowAddRoleModal() {
  const { customRoleLimit, customRoleCount } = this.data
  if (customRoleCount >= customRoleLimit) {
    wx.showToast({ title: `最多添加${customRoleLimit}个角色`, icon: 'none' })
    return
  }
  this.onShowConsentModal()
}
```

`customRoleLimit` / `customRoleCount` 来自 `checkMembership` 返回（`settings.js:182-183`），均有 `|| 5` / `|| 0` 兜底。

### 2.4 bug 复现路径

设用户为 standard 会员，`custom_role_limit = 5`，历史操作：创建 5 个角色，删除 4 个。

| 集合状态 | 计数 |
|---|---|
| `custom_voice_roles` 总记录数 | 5（1 条 active + 4 条 inactive） |
| `is_active=true` 记录数 | 1 |

| 口径 | 查询 | 结果 |
|---|---|---|
| 列表显示（listVoices） | `is_active: true` | 1 个 ✅ |
| 配额计数（getCustomRoleCount） | 无 `is_active` 过滤 | 5 ❌ |

UI：`剩余 5 - 5 = 0 个`，`5 >= 5` 阻止新建 → 与列表"1 个"显示不一致。

### 2.5 次级 bug：`__consent_record__` 污染列表

`recordConsent` 创建的 `name='__consent_record__'`、`is_active=true` 记录会被 `listVoices` 当成普通角色返回，前端 `truncateRoleNameForDisplay` 截断后显示为乱码角色名。同时它也会被两个 `checkQuota` / `getCustomRoleCount` 都算进计数（因为它 `is_active=true`），造成"明明没创建过角色却显示 1 个、配额已用 1"。

---

## 三、审计方法

### 3.1 数据库直查（确认 bug 最直接）

用 tcb CLI 直查该用户的 `custom_voice_roles`（openid 取自日志：`oWK9j3cRlgAexr-LDkOxU9p97ey4`）：

```bash
# 总记录数（getCustomRoleCount 口径，错误）
tcb fn call checkMembership '{"openid":"oWK9j3cRlgAexr-LDkOxU9p97ey4","token":"<有效token>"}'
# 看返回的 custom_role_count

# 对照 listVoices 口径（正确）
tcb fn call voice-manager '{"action":"listVoices","openid":"oWK9j3cRlgAexr-LDkOxU9p97ey4","token":"<有效token>"}'
# 看 voices.length

# 直接查集合（最权威）
# 在云开发控制台或用 tcb db 查询：
#   custom_voice_roles.where({_openid:'oWK9j3cRlgAexr-LDkOxU9p97ey4'}).count()        → 错误口径数
#   custom_voice_roles.where({_openid:'...', is_active:true}).count()                 → 正确口径数
#   custom_voice_roles.where({_openid:'...', is_active:false}).count()                → 软删除遗留数
#   custom_voice_roles.where({_openid:'...', name:'__consent_record__'}).count()      → 同意记录数
```

若 `总数 > is_active=true 数`，即确认存在软删除遗留导致计数偏大。

### 3.2 云函数日志

```bash
tcb fn log checkMembership --limit 10    # 看 getCustomRoleCount 相关、custom_role_count 返回值
tcb fn log voice-manager  --limit 10    # 看 listVoices / checkQuota 的 count
```

关键日志点：
- `checkMembership/index.js:352` `quota available` — 含 `customVoiceRemaining`，但**不含 customRoleCount**，需看完整返回
- `voice-manager/index.js:173` `checkQuota result` — 含 `current` / `remaining` / `limit`
- `voice-manager/index.js:364` `listVoices result` — 含 `count`

### 3.3 客户端日志

当前 DEBUG 级日志默认不打印，需临时调高日志级别才能看到 `loadCustomRoles success`。可临时在 `settings.js:209` 改成 `logger.info` 复现。

### 3.4 审计日志对比

查 `voice_audit_logs` 集合，对比用户实际 `uploadVoice` 次数与 `custom_voice_roles` 集合记录数：

```bash
# 在云开发控制台查询：
#   voice_audit_logs.where({_openid:'...', action:'uploadVoice'}).count()    → 历史上传次数
#   voice_audit_logs.where({_openid:'...', action:'deleteVoice'}).count()    → 历史删除次数
# 期望：upload - delete ≈ custom_voice_roles.where(is_active:true).count()
# 若 custom_voice_roles 总数 ≈ upload 数，则确认软删除记录未被清理计入
```

### 3.5 一键体检脚本（建议）

在云开发控制台数据库脚本里跑：

```js
const db = cloud.database()
const r = await db.collection('custom_voice_roles').where({_openid:'<openid>'}).get()
const total = r.data.length
const active = r.data.filter(x => x.is_active).length
const inactive = r.data.filter(x => !x.is_active).length
const consent = r.data.filter(x => x.name === '__consent_record__').length
const realActive = r.data.filter(x => x.is_active && x.name !== '__consent_record__').length
console.log({total, active, inactive, consent, realActive, bugGap: total - realActive})
```

`bugGap > 0` 即该用户受此 bug 影响。

---

## 四、根因小结

**主因**：`cloudfunctions/checkMembership/index.js:243` 的 `getCustomRoleCount` 查询缺少 `is_active: true` 过滤，把软删除记录计入"已用角色配额"，导致 `customRoleCount` 虚高，触发 `customRoleCount >= customRoleLimit` 阻止新建，与 `listVoices` 的列表显示口径不一致。

**次因**：`voice-manager/index.js:357` 的 `listVoices` 未过滤 `name='__consent_record__'`，同意记录会显示为空角色并占用计数。

**架构原因**：同一"自定义角色数量"概念在两个云函数里各算一遍，口径不统一。`voice-manager.checkQuota` 是正确的，但设置页没用它。

## 五、修复方向（不在本文档范围，仅记录）

- **方案 A（最小改动）**：`checkMembership/index.js:245` 加 `is_active: true` 过滤
- **方案 B（口径统一）**：设置页改用 `voice-manager.checkQuota` 获取 `customRoleCount`/`customRoleLimit`，移除 `checkMembership` 这两个字段
- **附加**：`listVoices` 过滤 `name != '__consent_record__'`；`recordConsent` 考虑改用独立集合（如 `voice_consents`）而非塞进 `custom_voice_roles`
- **数据修复**：对受影响用户，可一次性清理 `custom_voice_roles` 中 `is_active=false` 的遗留记录（或直接物理删除），使现有计数回落到正确值
