# 音色分享：voiceId 间接查询方案 设计文档

> **状态**：✅ 设计已批准（"方案 B"）
> **日期**：2026-06-30
> **替代方案**：URL 直传 `voiceUri`（已落地于 `share-voice-prompt` + `share-voice-allow-save` 改动）

## Context

### 现状

音色分享当前在微信分享卡 URL 中直接编码 `voiceUri`：

```
/pages/index/index?p=<prompt>&v=<voiceUri>&s=<shareId>&f=<fromOpenid>[&a=1]
```

- `voiceUri` 是硅基流动 (`siliconflow.cn`) 的音色 URI，典型长度 **80~120 字符**（如 `speech:custom_voice:xxx:yyy`），URL 编码后体积翻倍
- 微信 `onShareAppMessage` 的 `path` 长度上限 **1024 字符**
- 当前分享链接长度约 400~500 字符（叠加 prompt + shareId + fromOpenid + allowSave）

### 已识别问题

| 问题 | 严重性 | 备注 |
|---|---|---|
| URI 是硅基流动音色凭证，URL 是半公开渠道（聊天记录、截图、爬虫可获取） | 中 | 默认音色在 SF 端是 private，B 端 API key 隔离；但泄露 URI 仍然构成信息外泄 |
| URI 长度固定占用，未来扩展参数空间紧张 | 中 | 现已接近 500 字符，留给产品迭代的空间收窄 |
| 仅凭 URI 无法判断音色是否已被原作者下架 | 低 | 接收方只在真去 SF 调一次时才知道 |
| API 风格不统一：现有 voice-manager 的所有操作都用 `voiceId`，唯独分享用 `voiceUri` | 低 | 一致性 |
| `pages/share/share.js` 用 `siliconflow_uri` 作 UI 选中 key，分享时再编码整个 URI | 中 | 链路长，调试成本高 |

## Goals

**核心目标**：把分享 ticket 中的 `voiceUri` 替换为 `voiceId`（云数据库主键 `_id`），由接收方在收到分享后通过后端鉴权查询获得 URI。

- URL 缩短 60~70%（`voiceId` 24 字符 vs `voiceUri` 80~120 字符）
- URI 不再外露到 URL，提升凭证保密性
- 后端拥有"音色可用性"判断能力（可拓展"音色已下架"提示）
- API 风格统一为 `voiceId`-based

## Non-Goals

- 不改变 TTS 合成路径（`CustomSiliconFlowTTSProvider` 仍按 `voice: <uri>` 调 SF）
- 不改变分享额度奖励逻辑（`share-reward` 不动）
- 不改变 `_saveSharedVoice` 的入参（仍按 URI 去重），**但调用入口移到 `_handleShareEntry` 中，且在 `resolveSharedVoice` 之后**
- 不解决"音色下架"提示（仅留 hook）
- 不重做 `listMyShares` 列表样式

## Design Decisions

### 1. URL 参数替换：`v=<voiceUri>` → `vid=<voiceId>`

**新格式**：
```
/pages/index/index?p=<prompt>&vid=<voiceId>&s=<shareId>&f=<fromOpenid>[&a=1]
```

| 字段 | 取值 | 校验 |
|---|---|---|
| `vid` | 24 字符十六进制（云数据库 `_id`） | 正则 `/^[a-f0-9]{24}$/i` |
| `v` | **删除** | — |

**理由**：
- `vid` 比 `id` 更明确（避免和未来其他 id 混淆）
- `voiceId` 与现有 `voice-manager.deleteVoice`/`saveSharedVoice` 参数名一致
- 24 字符相对 URI 缩短 70~80%，prompt 可放宽到 80 字符

### 2. 新增云函数 action：`voice-manager.resolveSharedVoice`

**入参**（云函数调用）：
```js
{
  action: 'resolveSharedVoice',
  openid: '<接收方 openid>',     // 鉴权用，来自 storage
  token: '<接收方 token>',       // 鉴权用，来自 storage
  fromOpenid: '<分享方 openid>',  // 从 URL 解析
  voiceId: '<vid>'                // 从 URL 解析
}
```

**出参**：
```js
// 成功
{ code: 0, name: '<音色名>', voiceUri: '<siliconflow URI>' }

// 失败
{ code: -1, error: '参数缺失' }
{ code: -2, error: 'token invalid' }
{ code: -3, error: 'voice_not_found' }   // 原作者音色已被删除
{ code: -4, error: 'voiceId 格式错误' }
```

**服务端行为**：
1. 校验 `openid + token`（与现有所有 action 一致）
2. 校验 `voiceId` 格式（24 位十六进制）
3. 校验 `fromOpenid` 格式（≥20 字符，与 `share-query.ts` 一致）
4. 查 `custom_voice_roles` where `{_id: voiceId, _openid: fromOpenid, name: db.command.neq('__consent_record__')}`
5. 命中 → 返回 `{name, voiceUri}`；未命中 → `voice_not_found`

**权限模型**：
- **任何人**都能查"任何 `fromOpenid` 下任何 `voiceId` 的 URI"——这是有意为之（接收方必须能拿到 URI 才能合成）
- 但**仅当** `voiceId` 真实存在于 `fromOpenid` 名下才返回 URI，不存在则 `voice_not_found`
- 这意味着爬虫拿到分享链接 + 自己的合法 openid/token，也能查到 URI，但**无法**：
  - 用任意 voiceId 探测（必须真实存在）
  - 绕过鉴权（必须传有效 token）

### 3. 接收方页面流程调整

**当前**（`pages/index/index.js:125 _handleShareEntry`）：
```js
async _handleShareEntry(share) {
  // 1. (可选) _saveSharedVoice(voiceUri, fromOpenid)
  // 2. _claimShareReward(...)
  // 3. controller.makeStory(prompt, openid, token, {customVoiceUri: voiceUri})
}
```

**新流程**：
```js
async _handleShareEntry(share) {
  // 1. resolveSharedVoice(fromOpenid, voiceId) → {name, voiceUri}
  //    若失败 → 降级：不指定 customVoiceUri，仅用默认音色合成
  // 2. (可选) _saveSharedVoice(voiceUri, fromOpenid)
  // 3. _claimShareReward(...voiceUri)
  // 4. controller.makeStory(prompt, openid, token, voiceUri ? {customVoiceUri: voiceUri} : undefined)
}
```

**关键改动**：
- `_handleShareEntry` 由"直接用 URL 中的 voiceUri"改为"先查 resolveSharedVoice 拿 voiceUri"
- `claimShareReward` 仍传 `voiceUri`，**但不传 `voiceId`**（后端从 voiceUri 反查 voiceId 不必要）
- 若 `resolveSharedVoice` 失败（音色已下架 / voiceId 无效），降级到默认音色合成，**不阻断**分享 session

### 4. `share_records` schema 扩展

**新增字段**：`voice_id`（可选，字符串）

- 写入位置：`share-reward` 云函数 `runClaimTransaction` 的 `share_records.add()`
- 写入值：来自 `event.voiceId`（**前端 URL 透传**，不靠服务端查 URI→voiceId 反查）
- 向后兼容：若 `event.voiceId` 缺省，`voice_id` 字段为 `null`（不报错）

**为什么不直接后端查 voiceId**：
- 后端需要 join `custom_voice_roles`（按 URI 反查），但 URI 不唯一（多个用户保存同一 URI 时不唯一）
- URL 透传 voiceId 最简单，零额外查询

### 5. `listMyShares` 返回结构扩展

**当前**：
```js
{ shareId, prompt, voiceUri, toOpenid, createdAt }
```

**新增可选字段**：
- `voiceId: string | null`（来自 `share_records.voice_id`）
- `voiceName: string | null`（后端 join `custom_voice_roles` 查 name，找不到则为 `null`）

**保持** `voiceUri` 字段不变（向后兼容现有 UI）。

### 6. `pages/share/share.js` 分享生成

**当前**：`onSelectVoice` 用 `siliconflow_uri` 作为 UI key，分享时把 `selectedVoiceUri` 传给 builder。

**新方案**：
- `selectedVoiceId` 取代 `selectedVoiceUri` 作为 UI key（因为 `loadCustomVoices` 返回的对象有 `id`）
- 默认音色（"小晓"）对应 `voiceId: ''`
- 分享时传 `voiceId: this.data.selectedVoiceId` 给 builder

**注意**：`loadCustomVoices` 返回的 `id` 已经是 `_id`（见 `cloudfunctions/voice-manager/index.js:443`），无需改动服务端。

### 7. 降级与错误处理

| 失败点 | 行为 |
|---|---|
| `vid` 格式不合法 | 静默忽略分享参数，走默认音色 |
| `resolveSharedVoice` 返回 `voice_not_found`（音色已被原作者删除） | 降级到默认音色合成，分享 session 仍启动；UI 可后续展示"音色已下架"提示（本次不实现 UI） |
| `resolveSharedVoice` 返回其他错误（网络/token） | 降级到默认音色合成，记 warn 日志 |
| `saveSharedVoice` 配额满 | 现状行为（静默失败）——本次不动 |

## File-level Changes

| 文件 | 改动类型 | 说明 |
|---|---|---|
| `cloudfunctions/voice-manager/index.js` | 修改 | 新增 `resolveSharedVoice` action + `isValidVoiceId` 校验；`listMyShares` 返回 voiceName join |
| `cloudfunctions/share-reward/index.js` | 修改 | `runClaimTransaction` 入参增加 `voiceId`（可选），写入 `share_records.voice_id` |
| `pages/index/share-query.ts` | 修改 | `ShareQuery`/`ParsedShareQuery` 用 `voiceId` 字段替代 `voiceUri`；`vid=` 参数替代 `v=` |
| `pages/share/share.js` | 修改 | `selectedVoiceId` 替代 `selectedVoiceUri`；分享传 voiceId |
| `pages/index/index.js` | 修改 | `_handleShareEntry` 改为先 `resolveSharedVoice` 再 save/claim/makeStory；不再直接用 URL 中的 voiceUri |
| `services/custom-voice.service.ts` | 修改 | 新增 `resolveSharedVoice(fromOpenid, voiceId): Promise<{code, name?, voiceUri?, error?}>` |
| `test/voice-manager/index.test.ts` | 修改 | 新增 `resolveSharedVoice` describe 块 |
| `test/share-reward/index.test.ts` | 修改 | 新增 `voice_id` 字段测试用例 |
| `test/share-query.test.ts` | 修改 | 适配 `voiceId`/`vid=` 替换 |
| `test/share-voice-flow-e2e.test.ts` | 修改 | E2E 流程适配 |

## Risks / Trade-offs

| 风险 | 缓解 |
|---|---|
| `resolveSharedVoice` 是新的云函数调用，失败会导致"音色丢失" | 默认音色降级路径；记 warn 日志 |
| URL 改动导致旧分享卡失效 | 接收方页面**兼容** `v=` 旧格式：若 `vid=` 缺失但 `v=` 存在，按 URI 直传旧逻辑降级执行（向后兼容窗口期，3 个月后删除） |
| voiceId 误传（恶意）导致他人音色信息泄露 | 服务端 `_id == voiceId && _openid == fromOpenid` 双校验，不存在则 `voice_not_found` |
| `resolveSharedVoice` 调用增加 ~200ms RTT | 在 `onAuthReady` 后调，恰好覆盖登录初始化时间，对用户无感 |
| `pages/share/share.js` 用 `voiceId` 作为 UI key 后，旧用户对"默认音色"的认知混淆 | UI 文案保持"默认音色"，仅存储 key 改成 `voiceId: ''` |

## Open Questions（已解决）

- ✅ 是否保留 URI 冗余？ **不保留**，仅做向下兼容（`v=` 旧链接）
- ✅ `listMyShares` 是否返回 voiceName？ **是**（后端 join）
- ✅ `share_records.voice_id` 何时写入？ **`share-reward` 接受 `voiceId` 入参**，由前端 URL 透传
- ✅ `resolveSharedVoice` 鉴权失败码？ **沿用现有** `-2 token invalid`

## Out of Scope

- UI 上展示"分享音色名"（虽然 `listMyShares` 会返回 voiceName，但 UI 暂不改）
- "音色已下架"提示 UI（仅后端支持，前端本次不动）
- 跨账号音色市场 / 公开音色库