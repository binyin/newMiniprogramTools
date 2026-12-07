# Token 鉴权机制

## 概述

本项目使用自建的 Token 鉴权机制保护敏感的后端接口（如 Edge TTS）。Token 由服务端生成、客户端持有、服务端验证，不依赖微信小程序的 `wx.login` 会话。

## 数据模型

`auth_tokens` 集合的结构：

| 字段 | 类型 | 说明 |
|------|------|------|
| `_openid` | string | 用户微信 openid |
| `token` | string | 32 字节随机 hex 字符串 |
| `expires` | number | 过期时间戳（毫秒） |
| `created_at` | date | 创建时间 |
| `is_active` | boolean | 是否有效 |

## 完整流程

```
app.js 启动
  └─ initUserAndAuth()
       ├─ getOpenid()            ← 获取用户 openid
        └─ getAuth()              ← 生成 token（openid由云函数内部自动获取）
            ├─ 使旧 token 失效
            ├─ randomBytes(32).toString('hex')
            ├─ 写入 auth_tokens 集合
            └─ 返回 { token, expires, membership, config }

globalData.authToken = token    ← 存入内存

TTS 调用时
  └─ convertViaCloud()
       ├─ 从 globalData.authToken 读 token
       ├─ 从 Storage 读 openid
       └─ 调用 edge-tts-proxy({ text, openid, token })

edge-tts-proxy 鉴权
  └─ validateTokenSecure(openid, token)
       ├─ 命中内存缓存？→ 直接返回
       └─ 查库：auth_tokens.where({ _openid, token, is_active:true, expires > now })
            ├─ 有记录 → 有效，写入缓存（TTL 50s）
            └─ 无记录 → 401

Token 过期时
  └─ convertViaCloud() 捕获 401
       ├─ 调 getAuth() 刷新 token
       ├─ 更新 globalData.authToken
       └─ 递归重试（isRetry=true 防无限循环）
```

## 各角色职责

### 1. 服务端生成（`cloudfunctions/getAuth/index.js`）

- **入口**: `app.js:initUserAndAuth()`，app 启动时调用
- **限流**: 每 openid 10次/分钟，每 IP 30次/分钟
- **Token 生成**: `crypto.randomBytes(32).toString('hex')`
- **过期时间**: 查 `system_config` 的 `token_expire_hours`，默认 24 小时
- **旧 Token 失效**: 生成新 token 前，将该 openid 所有 `is_active: true` 的 token 标记为 `false`
- **返回数据**: token、expires、membership（含权益信息）、config（系统配置如 LLM 模型、故事长度限制）

### 2. 客户端持有（`app.js`）

- **存储位置**:
  - 内存: `getApp().globalData.authToken`
  - 持久: `wx.getStorageSync('auth_data')`
- **刷新时机**:
  - app 启动时 `initUserAndAuth()`
  - app 从后台恢复时 `refreshSessionIfNeeded()`
  - TTS token 过期时 `convertViaCloud()` 自动刷新

### 3. 服务端验证（`cloudfunctions/edge-tts-proxy/index.js`）

- **入口**: 每次 TTS 请求
- **鉴权函数**: `validateTokenSecure(openid, token)`
- **内存缓存**: `Map<openid_token, { expires, valid }>`，TTL 50秒
- **缓存穿透**: 查 `auth_tokens` 数据库，条件 `_openid=openid && token=token && is_active=true && expires > now`
- **限流**: 每 openid 60次/分钟，每 IP 120次/分钟
- **安全限制**: 单段文本不超过 160 字符
- **鉴权失败返回**: `{ code: 401, msg: 'token 无效或已过期' }`

### 4. 客户端恢复（`utils/cloud-recovery.ts`）

- `callWithRecovery()`: 在 `cloud.callFunction` 调用外包装，检测 SDK 级错误（session/login/auth/expire 相关错误）
- `recoverCloudSession()`: 重新 `cloud.init` + 调 `getAuth` 更新 token
- **注意**: `callWithRecovery` 只处理云 SDK 级异常（`cloud.callFunction:fail`），不处理应用层 401
- **应用层 401 处理**: 在 `tts.service.ts:convertViaCloud()` 的 catch 中单独检测并刷新 token

## 边界情况处理

| 场景 | 处理方式 |
|------|----------|
| Token 过期 | `convertViaCloud()` 检测 401 → 调 `getAuth` 刷新 → 重试（1次） |
| 云 SDK session 过期 | `callWithRecovery()` 检测 session 错误 → `recoverCloudSession()` → 重试 |
| 高并发 Token 互刷 | `refreshSessionIfNeeded()` 在 auth 未初始化完成时跳过，避免并发 `getAuth` 互相 invalidate |
| Token 缓存穿透 | `validateTokenSecure()` 用内存缓存 50s，缓存过期后查库 |
| 限流 | `edge-tts-proxy` 和 `getAuth` 均有独立限流配置，达限时返回 `{ code: 429 }` |

## 相关文件索引

| 文件 | 作用 |
|------|------|
| `cloudfunctions/getAuth/index.js` | Token 生成 |
| `cloudfunctions/edge-tts-proxy/index.js` | Token 验证（TTS 鉴权） |
| `app.js` | Token 初始化与持有 |
| `services/tts.service.ts` | Token 消费与过期重试 |
| `utils/cloud-recovery.ts` | 云 SDK session 恢复 + Token 刷新 |
| `cloudfunctions/*/rate-limit.js` | 限流中间件 |
