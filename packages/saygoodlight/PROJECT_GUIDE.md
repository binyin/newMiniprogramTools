## Architecture

### Directory Structure
```
├── pages/
│   ├── index/          # Main page (story player)
│   │   ├── index.js    # View layer (UI events)
│   │   ├── index.wxml  # Template
│   │   ├── index.wxss  # Styles
│   │   └── index.logic.ts  # Logic layer (business)
│   └── settings/       # Settings page
├── services/
│   ├── asr.service.ts          # 语音识别服务
│   ├── story.generator.ts      # 故事生成服务 (provider由DB配置)
│   ├── llm.stream.ts           # 前端流式调用 LLM (SSE)
│   ├── tts.service.ts          # TTS服务 (串行预生成, 播放进度驱动, 支持自定义音色)
│   ├── makestory.controller.ts # 主控制器 (编排 ASR→生成→TTS→播放)
│   ├── session-manager.ts      # 会话生命周期管理 (ASR→LLM→TTS→播放)
│   ├── custom-voice.service.ts # 自定义音色服务 (上传/列表/删除/查URI)
│   ├── voice-name-validator.ts # 角色名校验（≤8汉字/20英文）+ UI截断（4字）
│   ├── voice-role.config.ts    # 内置角色配置 (5个) + getVoiceById
│   ├── audioQueue.service.ts   # 音频队列管理器 (顺序播放)
│   ├── api-key.ts              # API Key 缓存/获取 (多provider)
│   ├── cache-manager.ts        # 统一缓存管理
│   └── story.status.ts         # 状态枚举与日志
├── utils/
│   ├── crypto.ts          # AES-256-CBC 解密（用于解密API Key）
│   ├── audioManager.js   # Audio playback manager
│   ├── logger.js         # Client-side logger (DEBUG_ENABLED toggle)
│   └── util.js           # Utilities
├── cloudfunctions/
│   ├── getOpenid/        # 获取用户openid
│   ├── getAuth/          # 获取临时访问Token + 创建用户
│   ├── checkMembership/  # 校验会员状态和额度
│   ├── story-proxy/      # 故事生成 (DeepSeek, 保留备用)
│   ├── get-api-key/      # 获取加密的API Key (多provider: deepseek/siliconflow)
│   ├── asr-proxy/        # 语音识别 (Baidu, 未使用)
│   ├── edge-tts-proxy/   # Edge TTS (内置角色)
│   ├── ai-tts-proxy/     # SiliconFlow TTS (保留备用)
│   ├── voice-manager/    # 自定义音色管理 (上传/列表/删除/配额)
│   │   ├── index.js           # 主入口
│   │   └── voice-name.js      # customName生成 + name校验
│   ├── baidu-asr-key/    # 百度ASR密钥分发
│   ├── consumeQuota/     # 消耗额度 + 记录运营数据
│   ├── redeemCode/       # 兑换码兑换
│   ├── uploadLog/        # 前端日志上报
│   ├── queryLogs/        # 日志查询 (运营)
│   ├── cleanExpiredData/ # 定时清理过期数据
│   ├── migrate-membership/ # 会员数据迁移 (一次性)
│   └── init-data/        # 数据初始化（测试用）
└── test/
    └── integration.test.js
```

### MVVM Pattern (View/Logic)
- `*.js` + `*.wxml` = View layer (UI events, data binding)
- `*.logic.ts` = Logic layer (business, data transforms)
- Services in `services/` for reusable API wrappers

### Cloud Function Flow

```mermaid
graph TD
    User((用户)) -->|1. 语音输入| MiniApp[小程序前端]
    
    subgraph 启动认证
        MiniApp -->|2. 获取Token| CF_Auth[云函数: getAuth]
        CF_Auth -->|返回 token| MiniApp
    end

    subgraph 录音阶段 (并行)
        MiniApp -->|3. 语音识别| SF_ASR[硅基流动 ASR API]
        MiniApp -->|4. 验证额度| CF_Quota[云函数: validateQuota]
        CF_Quota -->|{allowed, remaining}| MiniApp
        SF_ASR -->|文本结果| MiniApp
    end

    subgraph 生成阶段
        MiniApp -->|5. 流式生成| LLM[LLM (provider由DB配置)]
        LLM -->|6. 首段到达| MiniApp
        MiniApp -->|7. 消耗额度| CF_Consume[云函数: consumeQuota]
        MiniApp -->|8. TTS预生成| CF_TTS[云函数: edge-tts-proxy]
    end

    subgraph 基础设施层
        CF_TTS -->|模拟WS握手| MS_Edge[微软 Edge-TTS 服务]
        MS_Edge -->|二进制流| CF_TTS
        CF_TTS -->|二进制音频| MiniApp
    end

    MiniApp -->|9. 顺序连播| AudioMgr[前端音频队列管理器]
```

#### 前端流式架构

```mermaid
sequenceDiagram
    participant F as 小程序前端
    participant CF as 云函数 get-api-key
    participant LLM as LLM (provider由DB配置)

    F->>CF: 请求API Key (openid + token, provider)
    CF->>CF: 校验token
    CF->>CF: AES-256-CBC 加密 Key
    CF-->>F: 返回 encryptedKey + iv
    F->>F: AES-256-CBC 解密 → 明文API Key
    F->>LLM: 请求流式生成 (stream:true)
    LLM-->>F: data: {"delta":{"content":"..."}}
    F->>F: 累积token，检测句子边界
    F->>F: 遇句号切分段落
    Note over F: 首段立即TTS; 后续由播放进度驱动预生成
```

#### Cloud Functions

| 函数名 | 功能 | 入参 | 出参 |
|--------|------|------|------|
| `getOpenid` | 获取微信openid | - | { openid } |
| `getAuth` | 获取临时访问Token（openid由云函数内部自动获取） | 无 | { token, expires } |
| `validateQuota` | 校验用户当日额度（录音阶段只读） | openid, token | { allowed, remaining, reason? } |
| `consumeQuota` | 消耗额度 + 记录运营数据（首段LLM触发） | openid, token, storyId | { code, remaining_quota } |
| `story-proxy` | 故事生成 (DeepSeek, 保留备用) | openid, token, text | { code, text } |
| `get-api-key` | 获取加密的API Key (deepseek/siliconflow) | openid, token, provider | { code, encryptedKey, iv, algorithm } |
| `asr-proxy` | 语音识别 (Baidu, 未使用) | openid, token, audioUrl | { code, text } |
| `edge-tts-proxy` | Edge TTS (内置角色) | text, voice, speed, openid, token | { code, data: buffer } |
| `ai-tts-proxy` | SiliconFlow TTS (保留备用) | text, voice, speed | { code, data: buffer } |
| `voice-manager` | 自定义音色管理 (上传/列表/删除/我的分享) | action(checkQuota/uploadVoice/listVoices/deleteVoice/listMyShares), openid, token, [name/audioBase64/text/voiceId/skip/limit] | { code, ... } |
| `share-reward` | 分享卡奖励 (双方 daily_quota +5，新接收方判定) | action(claim), shareId, fromOpenid, toOpenid, [prompt, voiceUri] | { code, fromAdded, toAdded, isNewReceiver } |
| `baidu-asr-key` | 百度ASR密钥分发 | openid, token | { code, encryptedKey, iv } |
| `checkMembership` | 校验会员状态 + 返回今日剩余额度 | openid, token | { code, membership_type, expire_date, daily_quota, remaining_quota, allowed } |
| `redeemCode` | 兑换码兑换 | openid, token, code | { code, message?, membership_type, expire_date } |
| `uploadLog` | 前端日志上报 | openid, token, logs | { code } |
| `queryLogs` | 日志查询 (运营) | filters | { code, logs } |
| `cleanExpiredData` | 定时清理过期数据 (定时触发) | - | { code, results } |
| `migrate-membership` | 会员数据迁移 (一次性) | action: migrate/check | { code, ... } |
| `getConfig` | 获取系统配置 | key? | { config: {...} } |
| `init-data` | 数据初始化（测试用） | action: init/clear/query | { code, results } |

## Cloud Function Config Variables

⚠️ API key 通过 `tcb fn config update` 单独设置，不在 git 中跟踪。

| Variable | Set for function | Description |
|----------|-----------------|------------|
| `DEEPSEEK_API_KEY` | `get-api-key` | DeepSeek API key |
| `SILICON_FLOW_API_KEY` | `get-api-key`, `voice-manager` | SiliconFlow API key |
| `BAIDU_ASR_APPID` | `baidu-asr-key` | 百度语音识别 AppID |
| `BAIDU_ASR_API_KEY` | `baidu-asr-key` | 百度语音识别 API Key |
| `BAIDU_ASR_SECRET_KEY` | `baidu-asr-key` | 百度语音识别 Secret Key |
| `AES_SHARED_KEY` | `get-api-key`, `baidu-asr-key` | AES-256-CBC 共享密钥 |

### 🔑 API Key 管理铁律

1. **云函数读 key：从环境变量 `process.env` 读取，禁止从数据库 `config`/`system_config` 集合读 key**。
   - 配置了 key 的云函数：`getAuth`（无 key，生成 token）、`voice-manager`（`SILICON_FLOW_API_KEY`）、`baidu-asr-key`（`BAIDU_ASR_*`）、`get-api-key`（`DEEPSEEK_API_KEY`/`SILICON_FLOW_API_KEY`/`AES_SHARED_KEY`）。
   - 其余云函数（`getOpenid`/`edge-tts-proxy`/`consumeQuota`/`checkMembership`/`redeemCode`/`uploadLog`/`queryLogs`/`cleanExpiredData`/`migrate-membership`）无需 key。
2. **前端用 key：统一通过 `services/api-key.ts` 的 `getCachedApiKey`/`preloadApiKey` 获取**，调用 `get-api-key` 云函数取加密 key 并解密缓存。禁止 `wx.getStorageSync('xxx_api_key')` 直读本地存储（无写入点，永远空）。
3. **新增 key 配置流程**：云函数环境变量用 `tcb fn config update <name> --env KEY=value` 设置；若前端也需要，在 `get-api-key` 云函数的 `apiKeys` 映射表加一行，并在 `api-key.ts` 用对应 provider 取。

## Database

### 集合设计

| 集合名 | 用途 | 主要字段 |
|--------|------|----------|
| `users` | 用户信息 | openid, phone, membership_type, membership_expire_date, daily_quota, daily_quota_date, received_share_reward_at, created_at |
| `stories` | 故事记录 | openid, text, paragraphs, audio_urls, cover_image, created_at, duration |
| `daily_usage` | 每日使用统计 | openid, date, story_count, used_quota |
| `redeem_codes` | 兑换码 | code, type (VIP天数), used_count, used_by |
| `auth_tokens` | 临时访问Token | _openid, token, expires, created_at, is_active |
| `custom_voice_roles` | 自定义音色 | _openid, name, custom_name, siliconflow_uri, preview_text, is_active, created_at, deleted_at |
| `voice_audit_logs` | 音色操作审计 | _openid, action, voice_name, voice_uri, result, created_at |
| `client_logs` | 前端上报日志 | level, module, action, context, timestamp, expire_at |
| `rate_limits` | 云函数限流计数 | _id, count, _ttl |
| `code_rate_limits` | 兑换码限流 | _openid, timestamps |
| `code_audit_logs` | 兑换码审计 | _openid, code, action, created_at |
| `system_config` | 系统配置 | key, value |
| `share_records` | 分享卡记录 | _id=shareId, from_openid, to_openid, prompt, voice_uri, created_at |

### 数据结构

```javascript
// users - 用户表
{
  _id: ObjectId,
  _openid: String,         // 微信openid
  phone: String,           // 会员手机号 (二期)
  membership_type: Number, // 0:游客, 1:会员
  membership_expire_date: Date | null, // 会员到期时间（主用字段）
  // [兼容字段] 早期多档位体系遗留，仅 checkMembership / voice-manager / migrate-membership 仍会读这俩字段兜底识别老会员。
  // ⚠️ 新数据应只写上面两个字段。所有写入路径（redeemCode / consumeQuota / cleanExpiredData / migrate-membership）必须只写主字段，
  // 否则会出现"老字段有值 + 新字段为空"导致会员不显示的 bug（参见 2026-07-02 bugfix commit）。
  standard_membership: { expire_date: Date | null, is_active: Boolean } | null,
  max_membership: { expire_date: Date | null, is_active: Boolean } | null,
  daily_quota: Number,     // 当前剩余额度（含分享奖励，每日重置）
  daily_quota_date: String, // 额度对应日期 YYYY-MM-DD，跨天自动重置
  received_share_reward_at: Date | null, // 是否曾接受过分享奖励（null=新接收方）
  created_at: Date,
  updated_at: Date
}

// 📌 会员判定规则（避免重蹈字段错位 bug）
// checkMembership.isMember() 按以下顺序判定，任一命中即认为会员有效：
//   1. membership_type=1 && membership_expire_date > now
//   2. standard_membership.expire_date > now  (老字段兼容)
//   3. max_membership.expire_date > now      (老字段兼容)
// pickMemberExpireDate() 返回三者中"最晚未过期时间"，用于响应中的 expire_date。
// 写入侧（redeemCode / cleanExpiredData / consumeQuota / migrate-membership）必须只写主字段
// membership_type + membership_expire_date，**禁止**只写 standard_membership / max_membership。

// stories - 故事表
{
  _id: ObjectId,
  openid: String,
  text: String,           // 完整故事文本
  paragraphs: [String],    // 分段后的段落数组 (每段约50字)
  audio_urls: [String],    // 生成的音频URL数组
  cover_image: String,    // 封面图URL
  duration: Number,        // 总时长(秒)
  play_position: Number,   // 当前播放位置
  is_continuation: Boolean, // 是否是续讲的故事
  previous_story_id: ObjectId, // 关联的前一个故事ID
  created_at: Date
}

// daily_usage - 每日使用记录
{
  _id: ObjectId,
  openid: String,
  date: String,            // YYYY-MM-DD 格式
  story_count: Number,     // 今日生成故事数
  total_duration: Number,  // 今日播放总时长
  created_at: Date
}

// auth_tokens - 临时访问Token
{
  _id: ObjectId,
  openid: String,
  token: String,           // 32位随机Token
  expires: Number,         // 过期时间戳(毫秒)
  created_at: Date,
  is_active: Boolean       // 是否有效
}

// custom_voice_roles - 自定义音色
{
  _id: ObjectId,
  _openid: String,         // 用户openid
  name: String,            // 用户输入的角色名（中文/英文均可，≤8汉字/20英文）
  custom_name: String,     // 硅基流动customName (<openid前10位>_<name的MD5前6位>)
  siliconflow_uri: String, // 硅基流动返回的音色URI (speech:xxx:xxx:xxx)
  preview_text: String,    // 上传时的预览文本
  is_active: Boolean,      // 软删除标记
  consent: Boolean,        // 声纹使用同意状态（微信合规要求）
  created_at: Date,
  deleted_at: Date         // 软删除时间
}

// voice_audit_logs - 音色操作审计日志
{
  _id: ObjectId,
  _openid: String,
  action: String,          // 'uploadVoice' | 'deleteVoice'
  voice_name: String,
  voice_uri: String,
  result: String,          // 'success'
  created_at: Date
}

// system_config - 系统配置
{
  _id: ObjectId,
  key: String,             // 配置键名
  value: any               // 配置值
}

// share_records - 分享卡记录
{
  _id: String,             // shareId（24字符uuid，天然主键防重放）
  _openid: String,         // 接收方 openid（云数据库自带）
  from_openid: String,     // 分享方 openid
  to_openid: String,       // 接收方 openid（冗余存储便于查询）
  prompt: String,          // 分享的 prompt（截断40字符）
  voice_uri: String | null, // 分享的音色 URI（空 = 默认小晓）
  created_at: Date         // 分享创建时间
}
```

### 系统配置 (system_config)

| 配置键 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| `max_story_length` | number | 800 | 故事最大字数 |
| `paragraph_length` | number | 40 | LLM段落切分目标长度，首段无条件按第一个句号切分，后续段落以此值为最小长度寻找句号切分，由客户端 `llm.stream.ts` 的 `LLMConfig.paragraphLength` 读取 |
| `token_expire_hours` | number | 24 | Token有效期(小时) |
| `default_daily_quota` | number | 5 | 默认每日免费次数 |
| `default_expire_days` | number | 15 | 新用户体验期(天) |
| `custom_role_limit` | number | 5 | 所有用户统一可添加自定义角色上限 |
| `member_daily_quota` | number | 10 | 会员每日故事额度 |
| `share_reward_bonus` | number | 5 | 分享奖励增加的额度 |
| `rate_limit_{function}_openid` | number | 见下方 | 按openid限流，每分钟最大请求数 |
| `rate_limit_{function}_ip` | number | 见下方 | 按IP限流，每分钟最大请求数 |

### 云函数限流 (Rate Limit)

所有7个业务云函数（getOpenid/getAuth/consumeQuota/edge-tts-proxy/baidu-asr-key/redeemCode/uploadLog）均内置限流保护。限流代码在 `cloudfunctions/*/rate-limit.js`。

**限流机制**：
- 滑动窗口：每分钟一个窗口，用 `rate_limits` 集合记录每个 (function + 维度 + 标识 + 时间窗口) 的计数
- 双重维度：按 openid 和 客户端IP 分别计数，任一超限即返回 `429`
- 降级保护：数据库异常时自动放行（fail-open）

**默认限流值（每分钟）**：

| 云函数 | openid 限流 | IP 限流 |
|--------|------------|---------|
| getOpenid | 30 | 100 |
| getAuth | 10 | 30 |
| consumeQuota | 10 | 30 |
| edge-tts-proxy | 60 | 120 |
| baidu-asr-key | 15 | 30 |
| redeemCode | 10 | 20 |
| uploadLog | 100 | 300 |

**覆写方式**：在 `system_config` 集合中添加 `rate_limit_{functionName}_openid` / `rate_limit_{functionName}_ip` 记录，优先级高于默认值。例如：
- key: `rate_limit_getAuth_openid`, value: `20`
- key: `rate_limit_getAuth_ip`, value: `50`

**数据结构（rate_limits 集合）**：
```javascript
{
  _id: String,        // {function}:{dimension}:{key}:{windowStart}
  count: Number,      // 当前窗口计数
  _ttl: Date          // TTL自动过期时间（2分钟后）
}
```

### 会员规则

- **新用户**：每天5次故事额度，每个故事600字
- **会员用户**：每天额度由 `system_config: member_daily_quota` 控制（默认从 getConfig 读 10）
- **有效期**：15天体验期，到期后只能听历史故事
- **额度日更新**：基于 `daily_usage` 集合的 docId 自然按天隔离，不需要额外重置逻辑
- **续讲**：连续播放设置自动淡出时间，默认10分钟，故事播完后自动调用续讲接口
- **会员状态查询**：通过 `checkMembership` 云函数，返回 `membership_type` (0/1) + `expire_date` (ISO) + `daily_quota` + `remaining_quota` + `allowed`
- **兑换码延期**：通过 `redeemCode` 云函数，VIP 天数由 `redeem_codes.type` 控制（月卡 30 / 季卡 90 / 年卡 365），返回 `expire_date`
- **过期降级**：`cleanExpiredData` 定时任务每日凌晨 3:00 把 `membership_type=1 && membership_expire_date<now` 的用户降为 0

> 额度不缓存在本地。录音时通过 `validateQuota` 实时校验，首段 LLM 时通过 `consumeQuota` 原子消耗。

### 会员字段约定（重要）

| 字段 | 类型 | 写入方 | 读取方 | 备注 |
|------|------|--------|--------|------|
| `membership_type` | Number (0/1) | redeemCode, cleanExpiredData, migrate-membership | checkMembership, consumeQuota, voice-manager | 主用字段 |
| `membership_expire_date` | Date \| null | redeemCode, cleanExpiredData, migrate-membership | checkMembership, consumeQuota | 主用字段 |
| `standard_membership.expire_date` | Date \| null | 仅历史数据 | checkMembership, voice-manager (兜底) | ⚠️ 兼容字段，禁止新数据写入 |
| `max_membership.expire_date` | Date \| null | 仅历史数据 | checkMembership, voice-manager (兜底) | ⚠️ 兼容字段，禁止新数据写入 |

**读取顺序**（`checkMembership.isMember`）：
1. `membership_type=1 && membership_expire_date > now` → 会员
2. `standard_membership.expire_date > now` → 会员（兜底老数据）
3. `max_membership.expire_date > now` → 会员（兜底老数据）

**响应字段映射**（`checkMembership.buildResponse`）：
- 入参响应 `expire_date` = 三者中"最晚未过期时间"（`pickMemberExpireDate`）
- 客户端（settings.js / index.logic.ts）读取时统一用 `res.expire_date`，**禁止** 只读 `res.standard_expire_date` / `res.max_expire_date`（这两个字段不在响应中，是数据库字段名）
- redeemCode 响应也只含 `expire_date`，不含 `active_membership_level` / `standard_expire_date` / `max_expire_date`

### 用户凭证体系

#### 概述

本系统采用 **openid + auth_token** 双因子认证，所有需要权限校验的服务端 API 调用均需同时携带这两个凭证。额度数据不在本地缓存，每次录音时通过 `validateQuota` 云函数实时校验。

#### 凭证类型

| 凭证 | 说明 |
|------|------|
| `openid` | 微信用户唯一标识，启动时通过 `getOpenid` 云函数获取并持久化至 Storage |
| `auth_token` | 临时访问令牌，启动时通过 `getAuth` 云函数生成，有效期 `token_expire_hours` 小时 |

#### 前端凭证存储

| 存储位置 | 用途 |
|----------|------|
| Storage `openid` | 持久化，首次获取后一直保留 |
| Storage `userData` | `getAuth` 返回的完整用户数据（含 token、系统配置） |
| globalData `authToken` | 当前有效 token，各服务统一从此处获取 |

**前端凭证读取规范**：所有服务统一从 `getApp().globalData.authToken` 获取。

#### 后端凭证验证

所有需鉴权的云函数在入口处 validateToken：

```javascript
async function validateToken(openid, token) {
  const db = cloud.database()
  const result = await db.collection('auth_tokens').where({
    _openid: openid,
    token: token,
    is_active: true,
    expires: db.command.gt(Date.now())
  }).get()
  return result.data && result.data.length > 0
}
```

#### getAuth 简化流程

```
前: rateLimit → 失效旧token → getConfig(tok) → 入库 → checkMembership → getConfig(sys)
                     ↑ 6步串行, 含3次子函数调用 ↑

后: rateLimit → [失效旧token, getConfig(merge)] 并行 → 入库
                     ↑ 3步, 无嵌套子函数 ↑
```

| 步骤 | 操作 | 说明 |
|------|------|------|
| 1 | rateLimit | 限流检查 |
| 2 | 失效旧 token + getConfig(merge) | 并行执行：清理旧 token、获取配置 |
| 3 | 生成新 token 入库 | 写 auth_tokens 集合 |
| 返回 | `{ token, expires }` | 不返回 membership / quota 信息 |

### 用户登录流程

**首次使用**：
```
App启动 → getOpenid → getAuth(简化为token生成) → 页面可用
storage: openid, userData
globalData: authToken
```

**后续使用**：
```
App启动 → 读取 storage 的 openid → getAuth(生成新token) → 页面可用
```

### 故事额度管理

额度不缓存在本地，全程由云函数实时校验：

```
录音开始 ──────→ validateQuota(只读, 200ms) ──→ 不足 → 停录提示
     │                                                │
     │  ASR 并行处理                                   │ 充足
     │                                                │
     └── ASR 有效 → LLM 生成 ──→ 首段 ──→ consumeQuota(原子inc, 300ms)
                                                    │
                                                TTS 并行播放
```

**validateQuota（录音时并行）**：
- **触发时机**：`startRecording()` 与 ASR 同时发起
- **耗时**：~200-300ms，完全隐藏在用户说话时间内
- **操作**：读 daily_usage(今日) + 读 users.daily_quota
- **副作用**：无（只读）
- **返回**：`{ allowed: boolean, remaining: number, reason?: string }`

**consumeQuota（首段 LLM 时触发）**：
- **触发时机**：首段 LLM 段落到达时，与 TTS 预加载同时发起
- **耗时**：~200-300ms，隐藏在 TTS 预加载时间内
- **操作**：原子递增 daily_usage.story_count（`db.command.inc(1)`）
- **返回**：`{ code: 0, remaining_quota: number }`

**额度日更新机制**：

```
daily_usage 文档 ID: `{openid}_{YYYY-MM-DD}`

- 每次 consumeQuota 用当天日期生成 docId
- 第二天 date 不同 → 文档不存在 → 自动从 0 开始
- 无需定时任务或过期清理
```

| 场景 | daily_usage 文档 | story_count | 结果 |
|------|-----------------|-------------|------|
| Day1 首次 | 不存在 → 新建 | 1 | 1 ≤ 5 ✅ |
| Day1 第 5 次 | 存在 | 5+1=6 | 6 > 5 ❌ |
| Day2 首次 | 新 docId | 新建=1 | 1 ≤ 5 ✅ |

### 分享奖励 (share-reward)

分享闭环通过 `share-reward` 云函数实现（`cloudfunctions/share-reward/`），单次奖励增加双方 `daily_quota + share_reward_bonus`（默认 5）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `received_share_reward_at` | Date \| null | 首次接受分享奖励的时间（null = 新接收方，可再次接收） |

> ⚠️ **历史字段**：`share_bonus_remaining` / `custom_voice_usage` / `consumeVoiceQuota` action 已于 87e90ff 简化工作移除。当前分享奖励直接增加 `users.daily_quota`，不再有独立余额字段。
>
> ⚠️ **当前不再做"播放配额扣减"**——自定义音色 TTS 不消耗任何 daily_quota，会员等级只决定 TTS provider 选择。

### 分享卡记录 (share_records)

分享闭环引入的分享卡存储集合：

| 字段 | 类型 | 说明 |
|------|------|------|
| `_id` | String | shareId（24字符uuid，天然主键防重放） |
| `_openid` | String | 接收方 openid（云数据库自带） |
| `from_openid` | String | 分享方 openid |
| `to_openid` | String | 接收方 openid |
| `prompt` | String | 分享的 prompt（截断40字符） |
| `voice_uri` | String \| null | 分享的音色 URI（null = 默认小晓） |
| `created_at` | Date | 分享创建时间 |

### Storage 存储键

| 键名 | 用途 |
|------|------|
| `openid` | 微信用户ID |
| `auth_data` | getAuth 返回的认证数据 (含 token) |
| `userData` | 用户数据（含 token、配置，不含额度信息） |
| `selectedRoleId` | 当前选中角色ID (内置如 `xiaoxiao`，自定义如 `custom_<voiceId>`) |
| `playbackSpeed` | 播放语速 |
| `autoFadeMinutes` | 连续播放自动淡出时间 (分钟, 可选 15/30/45/60) |
| `bgmRatio` | 背景音乐比例 (二期) |
| `darkMode` | 深色模式开关 |
| `ttsVoice` | TTS音色 (兼容旧版) |
| `ttsProvider` | TTS提供商 (cloud/api, 兼容旧版) |
| `ttsCloudFunction` | TTS云函数 (edge-tts-proxy/ai-tts-proxy, 兼容旧版) |

### 日志系统

- **日志开关**：`utils/logger.js` 中的 `DEBUG_ENABLED` 变量，生产环境设为 `false`
- **日志级别**：debug, info, warn, error, cloudCall, cloudCallEnd
- **日志格式**：`[LEVEL] timestamp [TAG] message | data: {...}`
- **流程日志**：所有用户动作、服务调用、云函数调用均有日志


## 交互说明

### 1. 录音流程（全屏语音盲操）

**操作方式**：
- 屏幕任意空白处长按2秒开始录音
- 放开按钮结束录音

**视觉反馈**：
- 75%半透明效果在背景图上方显示识别到的文字
- "呼吸感"的淡入效果
- 高斯模糊 + 蓝色呼吸灯视觉反馈

**VAD语音活动检测**：
- 每100ms上传一个音频帧
- 检测能量值判断是否有语音活动
- 当静默（能量低于阈值）持续超过800ms时，触发部分识别
- 识别文本长度>12字时立即开始生成故事
- 用户放开按钮时，处理最终识别结果

### 执行流程时序图

```
用户长按 ─────────────────────────────────────────────────────> 放开
  │
  ├─[0-2s] 录音片段1 → ASR转文字 → 静默<800ms → 继续录音
  │                     ├─ validateQuota(并行, 200ms, 用户无感知)
  │
  ├─[2-4s] 录音片段2 → ASR转文字 → 静默>800ms → 立即开始生成故事 ⭐
  │                              │
  │                              ├─[额度校验结果] 不足→停录提示
  │                              └─[额度充足] → LLM生成 → TTS → 播放
  │                                               │
  │                                          ┌────┴────┐
  │                                          │ 首段到达  │
  │                                          └────┬────┘
  │                                          consumeQuota(并行)
  │                                          TTS预加载(并行)
  │
  └─[N] 最后片段 → ASR转文字 → 合并到故事prompt
```

### 函数执行关系（目标：录音结束→首段播放 < 5s）

| 阶段 | 函数/操作 | 耗时 | 说明 |
|------|-----------|------|------|
| 1.录音 | startChunkRecording() | 100ms/帧 | 每100ms上传一个录音片段 |
| 1a.额度校验 | validateQuota 云函数 | ~300ms | 与录音并行，用户说话期间完成，无感知 |
| 2.ASR | processRecordingChunk() | ~500ms | 静默>800ms时触发ASR识别 |
| 3.触发 | 文字>12字 | 累积 | 静默检测+文本长度>12字立即触发故事生成 |
| 4.获取Key | get-api-key + AES解密 | ~300ms | 前端流式：先取加密Key再解密 |
| 5.生成 | LLM (stream:true, provider由DB配置) | ~1-2s | 前端直连LLM，SSE流式 |
| 5a.额度消耗 | consumeQuota 云函数 | ~300ms | 首段到达时触发，与TTS预加载并行 |
| 6.TTS | preloadOne() | ~500ms/段 | 首段到达立即TTS；后续由播放进度驱动预生成(串行) |
| 7.播放 | AudioQueueManager | 立即 | 第一段音频ready即播放 |

**关键路径（录音结束→首段播放 < 5s）**：
1. ASR返回 (约1-2s)
2. LLM首段 (约2-3s) **+ consumeQuota并行**
3. TTS首段 (约0.5s)
4. **总计约3.5-5.5s**

**并行优化**：
- ASR与额度校验并行：validateQuota在用户说话期间完成
- LLM与额度消耗并行：consumeQuota在首段生成后触发，与TTS预加载重叠
- TTS与播放并行：首段TTS完成立即播放，后续段落由播放进度驱动预生成

**数据流说明**：
1. **用户文字**：ASR识别的文字字符串
2. **故事队列**：前端调用AI生成的故事，段落存储在 audioQueue
   - 首段(index=0)到达时立即触发 TTS 预生成
   - 后续段落到达后仅入队列，不触发 TTS
3. **语音队列 (TTS)**：由播放进度驱动预生成
   - 首段 TTS 完成 → 开始播放
   - 播放段落 N 时，`onPlayStart(N)` 触发段落 N+1 的 TTS 预生成
   - `preloadOne()` 串行执行，一次只转换一段
   - 正在转换段落 N+1 时，段落 N+2 到达 → 自动排为下一个待转换
   - 当播放完段落 N 但没有段落 N+1 的音频时，等待 TTS 完成（不跳过）

**本地缓存规则**：
- 用户本地缓存自己的语音故事队列，只缓存最近5个
- 故事超过5个，删除最早的故事缓存（包括音频和对应数据）

**统一缓存管理 (CacheManager)**：
- `audio_cache/`: 音频缓存目录，与storyHistory对齐，只保留最近5个故事
- `asr_cache/`: ASR临时文件目录，录音完成后清理
- 缓存目录结构与历史记录一致，故事名称作为目录名
- 故事播放完成后自动清理过期缓存

**音频预加载**：
- 双对象预载保证音频播放不间断
- 例如：M4播到70%时，前端已创建好InnerAudioContext_B并完成M5的src加载
- M队列中始终保持2段预加载，应对网络波动

### 2. 播放流程

**播放按钮**：
- 播放：按钮缓慢转动，按钮背景是一张故事插图
- 暂停：按钮停止转动，记录当前播放位置
- 未开始时点击播放：提示"空白处长按开始录音"

**旋转阻尼**：
- transition-timing-function: ease-in-out
- 暂停时缓缓停止，而非瞬间卡死，符合"安睡"调性

**断点续听**：
- 自动记录播放进度
- 支持下次进入时"接着听"

### 3. 历史记录

**功能概述**：
- 主页底部抽屉展示用户的故事历史
- 点击历史记录，自动播放该故事
- 最多保存最近5个故事

**数据结构**：
```typescript
interface Story {
  title: string        // 故事标题
  cover: string        // 封面图片
  audioUrls: string[]  // 音频URL数组
}
```

**存储规则**：
- 使用 `wx.setStorageSync('storyHistory', history)` 存储
- 最多保留5条记录，超出删除最早的
- 故事生成完成时立即保存（不等音频播放完成）

**播放指针管理**：
- `lastPlayedIndex`: 记录最后播放的故事索引
- 播放完成后自动更新指针
- 点击播放键时，如果空闲则播放最后的故事
- 点击历史记录设置 `currentHistoryIndex` 并自动播放

**UI交互**：
- 底部抽屉式设计，上滑展开
- 横向滚动浏览历史故事
- 点击故事卡片播放
- 点击遮罩层或把手关闭抽屉

### 4. 设置

| 功能 | 说明 |
|------|------|
| 角色选择 | 内置5个角色 + 用户自定义角色，单选。所有用户统一可添加5个自定义角色（`system_config: custom_role_limit`） |
| 添加自定义角色 | 录音15s mp3 → base64 → 上传硅基流动注册音色 → 写入 custom_voice_roles |
| 删除自定义角色 | 软删除数据库记录 + 调硅基流动 API 删除远端音色 |
| 自定义角色 TTS 配额 | 自定义角色不消耗任何 daily_quota（87e90ff 简化后），会员等级只决定 TTS provider 选择（详见 Gotchas #18） |
| 连续播放 | 自动淡出时间 [15/30/45/60] 分钟，默认15分钟。故事播完后自动续讲 |
| 语速调节 | 0.8x - 1.5x，粒度0.1，可跟随手指调节 |
| 背景音乐比例调节 | 二期付费功能 |
| 会员电话 | 二期功能 |
| 兑换码 | 兑换会员时长 |
| 版本显示 | 当前版本号 |
| 完成按钮 | 点击退出设置页面 |

**角色选择 UI 约束**（`patch_logic` 分支固定）：
- 内置角色在 `settings.wxml` 通过 `wx:if="{{item.id === 'xiaoxiao'}}"` 等条件过滤显示，修改显示集合需同步 `voice-role.config.ts` 与 `index.logic.ts:169` 的 `autoFadeMinutes` 选项数组
- picker range 为 `[15, 30, 45, 60]`，value 通过嵌套三元反查（基础库 3.15.2 下 WXS 导致 webview 渲染崩溃，已弃用 WXS）

**续讲逻辑**：
- 故事播完后调用生成故事接口
- prompt: "延续刚才的故事，再生成一个600字故事，主角不变，切换相识场景或者搭档"

### 核心服务类

| 类名 | 职责 |
|------|------|
| **MakeStoryController** | 纯门面，Page层唯一交互点，所有调用直接透传给 SessionManager |
| **StorySessionManager** | 顶层编排器，管理单个活跃故事会话完整生命周期，触发 quota 校验/消耗 |
| **StorySession** | 单故事容器，绑定 Generator→Player→AudioQueue 三段管线，驱动 generate→synthesize→play |
| **StoryPlayer** | 切角色+重派发编排层，持有 TtsSynthesizer+TtsQueue+AudioQueueLike |
| **StoryGenerator** | 封装 LLMStreamService，prompt→段落文本流 |
| **AudioQueueManager** | 全局单例音频队列，顺序播放段落音频 |
| **AsrService** | 录音+VAD+百度ASR，语音→文字 |
| **LLMStreamService** | 单活跃LLM流式会话，SSE/腾讯云AI |
| **EntitlementService** | 全局单例会员+配额，调用 validateQuota/consumeQuota 云函数 |
| **CustomVoiceService** | 自定义音色服务，封装 voice-manager 云函数调用 |
| **CacheManager** | 纯静态工具，文件系统音频缓存+历史持久化 |
| **TtsSynthesizer** | 单次TTS合成调用，管理 provider 生命周期 |
| **TtsQueue** | 段落级TTS队列，并发控制+去重 |
| **StoryPipelineTracker** | 纯被动观察者，采集管线各阶段时间戳 |
| **ToastHandler** | UI工具，页面toast/状态文字+自动消失 |
| **IndexLogic** | 页面逻辑静态方法，数据构建、存储操作 |

### TTS 云函数预热

在 `preload()` 阶段（用户登录后），根据当前选中角色 ID（`storage.selectedRoleId`）分流预热 TTS 通道：

| 角色类型 | 预热目标 | 机制 |
|---------|---------|------|
| 内置角色 (`xiaoxiao`/`yunxi`/...) | `edge-tts-proxy` 云函数 | `callWithRecovery('edge-tts-proxy', { text: '' })` 触发云函数新建 `MsEdgeTTS` 实例 + WebSocket 握手 |
| 自定义角色 (`custom_*`) | SiliconFlow 直连 | ① `preloadApiKey('siliconflow')` 预加载 API key ② `getVoiceUriByRoleId(roleId)` 查询音色 URI ③ 用 1 字文本 `'。'` 调一次 `/v1/audio/speech` 建立 TCP+TLS + 加载音色模型 |

预热由 `services/session-manager.ts` 的 `warmupTts()` 方法发起，`preload()` 和 `startRecording()` 两处调用，均为 fire-and-forget（不阻塞 PreloadDone）。

```typescript
// session-manager.ts:warmupTts 分流
private async warmupTts(): Promise<void> {
  const selectedRoleId = (wx as any).getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
  if (selectedRoleId.startsWith('custom_')) {
    await this.warmupSiliconflowTts(selectedRoleId)  // SiliconFlow 预热
    return
  }
  await this.warmupEdgeTts()  // edge-tts-proxy 预热
}
```

**为什么 SiliconFlow 不能传空文本**：官方 OpenAPI 规定 `input` 字段 `minLength: 1`，传空返回 400。故用最短文本 `'。'`（UTF-8 计费 3 字节，成本可忽略）模拟预热。

**预热失败处理**：所有错误 catch 后仅记录 `info`/`warn` 日志，不阻断主流程。后续真实 TTS 调用时若预热未完成，会按现有路径同步加载（降级但不报错）。

预热由 `services/session-manager.ts:43-53` 的 `preload()` 方法发起，与 ASR、LLM 配置预热并行执行：

| 预热项 | 耗时 | 说明 |
|--------|------|------|
| ASR credentials | ~500ms | 获取百度ASR密钥+AccessToken |
| LLM config | ~200ms | 获取provider/model/prompt配置 |
| TTS 预热 (内置) | ~200-500ms | 新建 MsEdgeTTS 实例+WebSocket握手 |
| TTS 预热 (自定义) | ~1000-2000ms | SiliconFlow API key + 1字文本 TTS (TCP+TLS+音色加载) |

预热失败不影响主流程（`catch` 中仅记录 `info` 日志）。

### TTS 预生成策略

**触发规则**：
1. 首段（index=0）到达 → 立即调用 `preloadOne()` → TTS 串行转换 → `setAudioReady` → 开始播放
2. 播放段落 N → `onPlayStart(N)` → 检查段落 N+1 文本存在 → 调用 `preloadOne(N+1)`
3. 段落 N+M 在 TTS 进行中到达 → 自动排为 `pendingPreload`，等当前完成后立即处理下一个

**串行保护**：
- `maxConcurrent = 1`，一次只转一段
- `currentPreloadIndex` 守卫，防止 `handleParagraph` 和 `onPlayStart` 重复触发
- `clearPending()` 在新故事开始或停止时清空待处理队列（reject pending Promise）

**取消策略**：不实现主动取消，新故事时 `clearPending()` 自然丢弃未完成的 TTS 任务。

### 自定义音色 (Custom Voice)

#### 概述

用户可上传一段录音到硅基流动注册自定义音色，TTS 合成时用该音色朗读故事。添加角色上限所有用户统一 5 个（`system_config: custom_role_limit`，默认 5）。

> ⚠️ **历史配额已废弃**：早期"普通2/日、标准80/月、MAX 200/月"的播放配额体系（`system_config: custom_voice_quota_*` + `users.custom_voice_usage` + `voice-manager.consumeVoiceQuota` action）已于 87e90ff 简化工作移除。当前自定义角色 TTS **不消耗** daily_quota，会员等级只决定 TTS provider 选择（内置走 edge-tts-proxy，自定义走 siliconflow 直连）。

#### 角色体系

| 角色类型 | ID 格式 | 存储 | TTS 路径 |
|---------|---------|------|---------|
| 内置角色 | `xiaoxiao` / `yunxi` / `xiaoyi` / `yunye` / `xiaonuo` | `services/voice-role.config.ts` (硬编码) | `edge-tts-proxy` 云函数 (微软 Edge TTS) |
| 自定义角色 | `custom_<voiceId>` | `custom_voice_roles` 集合 (按 _openid 隔离) | 前端直调硅基流动 `/v1/audio/speech` + `references` |

#### 架构

```mermaid
graph LR
  subgraph 设置页
    A[录音 15s mp3] --> B[base64 编码]
    B --> C[voice-manager.uploadVoice]
  end

  subgraph voice-manager 云函数
    C --> D[补 data URI 前缀]
    D --> E[fetch 硅基流动 /v1/uploads/audio/voice]
    E --> F[返回 voiceUri]
    F --> G[写入 custom_voice_roles]
    G --> H[写 voice_audit_logs]
  end

  subgraph 故事播放
    I[makeStory] --> J{customVoiceUri?}
    J -->|是| K[前端直调硅基流动 /v1/audio/speech]
    J -->|否| L[edge-tts-proxy 云函数]
    K --> M[音频落盘本地]
    L --> M
  end
```

#### 上传流程 (voice-manager 云函数)

1. **入参**：`action: 'uploadVoice'`, `openid`, `token`, `name`（用户输入，中文/英文均可）, `audioBase64` (纯 base64), `text` (预览文本)
2. **name 校验**（产品规则 2026-06-21）：≤8个汉字 或 ≤20个英文字符。`cloudfunctions/voice-manager/voice-name.js:validateDisplayName`。前端 `services/voice-name-validator.ts` 同步规则做即时反馈
3. **customName 生成**：硅基流动要求 `customName` 仅 `[a-zA-Z0-9_-]` 且 ≤64字符（不接受中文），云函数从 `(openid, name)` 生成 `<openid前10位>_<name的MD5前6位>`。例：`oWK9j3cRlgAexr-LDkOxU9p97ey4` + `贝塔11` → `oWK9j3cRlg_a3f2b1`
4. **API key**：从 `process.env.SILICON_FLOW_API_KEY` 读取（不走数据库）
5. **data URI 补全**：硅基流动要求 `data:audio/TYPE;base64,xxx` 格式，前端 `_fileToBase64` 返回纯 base64，云函数自动补 `data:audio/mp3;base64,` 前缀（兼容已传前缀的情况）
6. **HTTP 调用**：用 Node 18 内置 `fetch`（**禁止 `cloud.openapi.request`——那是微信开放接口封装，用微信 access_token，不能调第三方 API**）
7. **存储**：成功后写 `custom_voice_roles`（`is_active: true`，含 `name` 原始名 + `custom_name` 硅基流动名）+ `voice_audit_logs`（审计）
8. **错误处理**：参数错误透传具体 message；HTTP/网络错误统一返回"上传音色失败"

#### TTS 合成路径选择

`services/tts.service.ts:executeConvert` 根据 `config.customVoiceUri` 分流：

```typescript
if (this.config.customVoiceUri) {
  return this.convertViaApiWithDynamicVoice(text, index, storyId, this.config.customVoiceUri)
}
if (this.config.provider === 'cloud') {
  return this.convertViaCloud(text, index, storyId)  // 内置角色走 edge-tts-proxy
}
```

**自定义音色请求体**（硅基流动 `/v1/audio/speech`）：
```json
{
  "model": "FunAudioLLM/CosyVoice2-0.5B",
  "voice": "",                      // 动态音色时为空
  "input": "故事文本",
  "response_format": "mp3",
  "speed": 1.0,
  "references": [{ "uri": "speech:xxx:xxx:xxx" }]
}
```

**关键点**：
- `wx.request` 必须设 `responseType: 'arraybuffer'`，否则二进制 mp3 被当 JSON 解析成 Object
- API key 通过 `services/api-key.ts` 的 `getCachedApiKey('siliconflow')` / `preloadApiKey('siliconflow')` 获取（**静态 import，禁止 `await import()` 动态导入——小程序不支持运行时动态 import**）
- 音频落盘到 `${wx.env.USER_DATA_PATH}/audio_stories/${storyId}/${index}.mp3`

#### 删除流程

`deleteVoice` 软删除 `custom_voice_roles`（`is_active: false` + `deleted_at`），同时调硅基流动 `/v1/audio/voice/deletions` 删除远端音色。API 失败不阻断数据库软删除（只 warn），避免用户侧"删除"卡住，但会留下硅基流动侧孤儿音色。

#### 配额校验

`checkQuota` 读 `users` 表的 `standard_membership`/`max_membership` 过期时间（兼容老字段），取最高等级（MAX 优先），与 `custom_voice_roles` 当前活跃数量比较。**添加角色上限所有用户统一**，从 `system_config: custom_role_limit` 读取（默认 5），不再按会员等级区分。

> ⚠️ **不再做"播放配额扣减"**：自定义角色 TTS 不会触发任何额度扣减（87e90ff 简化后 `voice-manager.consumeVoiceQuota` action 已移除）。`checkMembership` 响应也不含 `custom_voice_quota` 字段。

#### 集合自动创建

`voice_audit_logs` 集合通过 `writeAuditLog` 函数幂等创建：首次写入遇 "collection not exist" 错误时 `db.createCollection` + 重试，`auditCollectionReady` 标记避免重复尝试。

## Output Display Rules

### 输出区显示规则

**显示位置**：主页底部 `whisper-zone`（`index.wxml:20-27`），通过 `{{statusText}}` 绑定显示。

### Display Zones

```
whisper-zone (180rpx, 底部固定)
┌──────────────────────────────────┐
│ displayTitle (28rpx, 半透明米色)  │ ← 标题，播放时始终显示
│ margin-bottom: 20rpx             │
│ statusText (34rpx, 亮米色)       │ ← 进度/错误/内容
│ currentParagraphText (34rpx)     │ ← 字幕（播放时替代statusText）
└──────────────────────────────────┘
```

### Display States

| 阶段 | displayTitle | statusText | currentParagraphText |
|------|-------------|------------|---------------------|
| 录音中 | 空 | "正在聆听..." | 空 |
| ASR识别中 | 空 | "让我想想..." | 空 |
| 生成中 | 提取的标题 | "让我想想..." (5s后消失) | 空 |
| 播放中 | 提取的标题 | 空 | 当前句子（字幕） |
| 错误 | 保持或隐藏 | 错误信息 (5s后消失) | 空 |
| 空闲 | 空 | "长按空白处开始录音" | 空 |

### 显示优先级

```
statusText + displayTitle  (最高优先级)
    ↓
currentParagraphText (播放中的字幕)
    ↓
voiceText 或 "正在聆听..." (录音中)
    ↓
"正在准备故事..." (isLoading)
    ↓
chapterInfo (章节信息)
    ↓
"空白处长按开始录音" (默认提示)
```

### Toast Categories

| 类型 | 最大长度 | 显示位置 | 显示时长 | 颜色 |
|------|---------|---------|---------|------|
| 进度 | ≤10字 | statusText | 5s自动消失 | 亮米色 |
| 错误 | ≤10字 | statusText | 5s自动消失 | 亮米色 |
| 内容 | 不限 | currentParagraphText | 跟随播放 | 米色 |

### Text Simplification

| 原文 | 精简后 |
|------|--------|
| 正在初始化，请稍候... | 正在初始化... |
| 请允许录音权限，否则无法使用语音讲故事功能 | 需要录音权限 |
| 少于5字，输入太短，请再说一遍 | 太短，请再说一遍 |
| 我听到了，让我理解一下... | 让我想想... |
| 获取LLM配置失败，请检查网络后重试 | 配置加载失败 |
| 未获取到API密钥，请重新登录 | 请重新登录 |
| 网络超时，请检查网络后重试 | 网络超时 |
| 网络连接失败，请检查网络后重试 | 网络错误 |
| 系统未就绪，请稍后重试 | 系统未就绪 |

### Subtitle Logic (多行静态 + 淡入淡出)

字幕不再水平滚动。段落全文在多行区域（4-5行）一次性显示，段落切换时使用 opacity 淡入淡出过渡：

```
段落文本: "从前有个小孩。他很勇敢。大家都喜欢他。"

显示:
  onPlayStart(text):
    setData({ fadeOpacity: 0 })                    ← 淡出
    setTimeout 300ms →
      setData({
        currentParagraphText: text,                ← 替换文本
        displayTitle: storyTitle,                  ← 更新标题
        fadeOpacity: 1                              ← 淡入
      })

  onTimeUpdate(current, duration):
    setData({ progress, currentTime, duration })   ← 仅进度，无滚动

视觉:
  transition: opacity 0.3s                         (平滑淡入淡出)
  字幕区 height: 290rpx, 字围 34rpx, line-height 1.6
  flex居中, 超长自动截断
```

### 错误/提示显示规范

- **禁止使用 wx.showToast 弹窗**（除非是权限授权等系统级提示）
- 所有业务错误和状态提示通过 `statusText` 显示在输出区
- 错误提示显示 5 秒后自动清除
- 提示文案简洁友好，避免技术术语
- 生成中时 `onParagraphGenerated` 清除 `statusText`，让段落文本正确显示

### 代码模式

```typescript
// 设置状态提示（自动5秒清除）
page.setData({ statusText: '提示信息' })
setTimeout(() => {
  page.setData({ statusText: '' })
}, 5000)

// 带标题的提示
page.setData({ statusText: '听懂了，让我想想...', displayTitle: '识别标题' })

// 生成中不显示段落文本，朗读时才跟随显示
```

## Sensitive Word Filter



## 文件头注释规范

每个核心服务文件顶部必须包含 JSDoc 头部注释，明确该类的职责边界，防止越界。

### 格式模板

```typescript
/**
 * ClassName = 一句话定位
 *
 * 职责:
 *   1. xxx
 *   2. xxx
 *
 * 禁止:
 *   - 不得 xxx
 *   - 不得 xxx
 *
 * 协作方:
 *   - XxxService → 调用它做 xxx
 *   - YyyManager → 被它调用做 xxx
 */
```

### 类职责速查表

| 类 | 定位 | 禁止 |
|----|------|------|
| StorySessionManager | 顶层编排器，管理单个活跃故事会话完整生命周期 | 直接管理音频播放、流式LLM、TTS合成、持久化历史 |
| StorySession | 单故事容器，绑定 Generator→Player→AudioQueue 三段管线 | 创建ASR、检查配额、解析音色、管理bgAudioManager |
| MakeStoryController | 纯门面，Page层唯一交互点，所有调用直接透传 | 包含任何业务逻辑 |
| AudioQueueManager | 全局单例音频队列，顺序播放段落音频 | TTS/LLM、管理bgAudioManager多实例 |
| StoryPlayer | 切角色+重派发编排层，持有 TtsSynthesizer+TtsQueue+AudioQueueLike | 拥有bgAudioManager、执行LLM、管理session生命周期 |
| AsrService | 录音+VAD+百度ASR，语音→文字 | LLM、TTS、session管理 |
| LLMStreamService | 单活跃LLM流式会话，SSE/腾讯云AI | TTS、ASR、session管理 |
| EntitlementService | 全局单例会员+配额 | 录音、LLM、TTS、session管理 |
| CacheManager | 纯静态工具，文件系统音频缓存+历史持久化 | 网络调用、音频播放 |
| ToastHandler | UI工具，页面toast/状态文字+自动消失 | 业务逻辑 |
| StoryGenerator | 封装LLMStreamService，prompt→段落文本流 | TTS、ASR、session管理 |
| StoryPipelineTracker | 纯被动观察者，采集管线各阶段时间戳 | 控制任何管线行为 |
| TtsSynthesizer | 单次TTS合成调用，管理provider生命周期 | 管理音频播放队列、LLM、ASR |
| TtsQueue | 段落级TTS队列，并发控制+去重 | 管理音频播放、LLM、ASR |
| BaseTTSProvider | TTS Provider基类：token刷新+错误包装 | 具体合成逻辑（由子类实现） |
| createTTSProvider | 工厂函数，根据config创建对应Provider实例 | 持有状态、执行业务逻辑 |

## Code Patterns

### Cloud Function Handler
```javascript
exports.main = async (event, context) => {
  // event contains: audioFileID, openid, text
  // return: { code: 0, storyId, audioUrls, ... }
}
```

### Page Logic
```typescript
// index.logic.ts - pure functions, no wx.* calls
export class IndexLogic {
  static buildStoryFromCloudResult(result) { ... }
  static loadSettings() { ... }
}

// index.js - calls logic, uses setData
Page({
  data: IndexLogic.getDefaultData(),
  onLoad() {
    this.setData(IndexLogic.buildPlayData(story))
  }
})
```

### Audio Manager Usage
```javascript
const { StoryAudioManager } = require('../../utils/audioManager.js')
const manager = new StoryAudioManager()
manager.init()
manager.loadStory(urls, () => manager.play())
```

## 分享音色流程 (审核改造后)

审核要求删除"允许朋友保存和转发"开关，弹窗永远不触发。分享链路由 ShareQuery → StorySession 创建（`type: 'shared'`），不再触发任何保存提示弹窗。

### 数据契约

```typescript
// services/story-session.ts
interface SharedSessionData {
  shareId: string
  fromOpenid: string
  voiceUri: string | null
}

class StorySession {
  readonly type: 'shared' | 'maked'    // 默认 'maked'
  readonly sharedData?: SharedSessionData
}
```

### 触发流程

```
share query (p/vid/v/s/f)
  ↓
pages/index/share-receiver.ts  解析
  ↓
pages/index/index.js  _handleShareEntry
  ↓
controller.makeStory(prompt, openid, token, {
  type: 'shared',
  sharedData: { shareId, fromOpenid, voiceUri }
})
  ↓
StorySession created  { type: 'shared', hasSharedData: true }
  ↓
正常播放 — 不触发保存弹窗
```

### 关键约束

- **playStory 路径默认 `type='maked'`**：永远不弹保存弹窗
- **share 路径 (`type='shared'`)**：只把音色带给接收方播放；不弹任何保存弹窗
- **page 不再持有 `saveVoicePopup` / `_pendingSharedShare.allowSave` / `_triggerSaveVoicePopup`**
- **API**：`controller.getActiveSession()` 仍暴露当前 session
- **兼容**：parser 遇到遗留的 `a=1` 参数静默忽略，不再映射到任何字段

## 性能指标

### 启动时间

| 阶段 | 耗时 | 说明 |
|------|------|------|
| openid 获取(缓存命中) | ~0ms | 直接读 Storage |
| openid 获取(首次) | ~500-1000ms | getOpenid 云函数 |
| getAuth (简化: 仅 token 生成) | ~500-1000ms | 失效旧token + getConfig(merge) + 入库，已去除 checkMembership |
| 页面渲染 + controller 就绪 | ~100ms | 同步构造 |
| **总计(首次)** | **~1.5-2.5s** | 去掉了 checkMembership + 二次 getConfig |
| **总计(缓存openid)** | **~1s** | 只多一次 getAuth |

### 故事生成时间（录音结束 → TTS首段播放）

| 阶段 | 耗时 | 并行隐藏 | 实际延迟 |
|------|------|---------|---------|
| ASR 处理 | 1-2s | - | 1-2s |
| validateQuota | 200-300ms | 与录音并行(用户说话期间) | 0ms |
| LLM 首段生成 | 2-3s | - | 2-3s |
| consumeQuota | 200-300ms | 与TTS预加载并行 | 0ms |
| TTS 首段 | 500ms | - | 500ms |
| **总计** | **3.9-6.1s** | | **3.5-5.5s** |

### 关键路径图

```
录音结束 ──→ ASR(1-2s) ──→ LLM首段(2-3s) ──→ TTS(0.5s) ──→ 播放
                              ↑                    ↑
                        consumeQuota(200ms,      validateQuota(200ms,
                        与TTS并行, 隐藏)          在录音期间已完成, 隐藏)
```

> 各阶段耗时取决于用户语言长度、ASR识别复杂度、LLM模型响应速度、网络延迟等，以上为典型参考值。

## Gotchas

1. **No TypeScript compilation in dev**: IDE compiles on save, no separate build step
2. **Cloud function hot reload**: 代码更新用 `tcb fn code update <name>`（不覆盖环境变量）；环境变量用 `tcb fn config update <name> --env KEY=value`
3. **Audio context lifecycle**: Must create in Page `onLoad`, destroy in `onUnload`
4. **Storage sync limits**: `wx.setStorageSync` is synchronous, avoid large data
5. **Paragraph limits**: Cloud function max 256MB memory, paragraph split at ~100 chars
6. **JS files don't support TypeScript**: Don't use `(wx as any)` syntax in .js files
7. **openid 无需用户授权**: 微信小程序自动通过 `cloud.getWXContext().OPENID` 获取
8. **storage 键名一致**：前端读取的 storage 键名必须与写入时一致
9. **流式依赖基础库 2.20.1+**: `wx.request` 的 `enableChunked` 和 `RequestTask.onChunkReceived` 需要基础库 2.20.1+
10. **前端AES解密**：`utils/crypto.ts` 是纯JS的 AES-256-CBC 解密实现，与云函数 `get-api-key` 共享 `AES_SHARED_KEY`
11. **前端直连 LLM**: 故事流式生成在前端直接调用 LLM API（baseUrl/config由 DB `system_config` 配置），不再经过云函数中转
12. **云函数调第三方 HTTP API 用 `fetch`**：Node 18+ 内置。**禁止 `cloud.openapi.request`**——那是微信开放接口封装（用微信 access_token），调硅基流动等第三方会报 `INVALID_WX_ACCESS_TOKEN`
13. **小程序不支持动态 `import()`**：`await import('./api-key.js')` 会 fetch 不存在的 URL 失败。必须用静态 `import { preloadApiKey } from './api-key'`（参考 `services/tts.service.ts:3` / `services/llm.stream.ts:3`）
14. **`wx.request` 取二进制响应必须设 `responseType: 'arraybuffer'`**：否则 mp3 等二进制数据被当 JSON 解析成 Object，`writeFile` 报 `The "data" argument must be of type string or Buffer... Received an instance of Object`
15. **硅基流动 audio 字段需 data URI 格式**：`data:audio/TYPE;base64,xxx`。前端 `wx.getFileSystemManager().readFile({encoding:'base64'})` 返回纯 base64，云函数需补前缀
16. **WXS 在基础库 3.15.2 下导致 webview 渲染崩溃**：`settings.wxml` 的 picker value 反查改用嵌套三元表达式，已弃用 WXS
17. **`voice_audit_logs` 等审计集合通过 `writeAuditLog` 幂等自动创建**：首次写入遇 "collection not exist" 时 `db.createCollection` + 重试，`auditCollectionReady` 标记避免重复尝试
18. **自定义角色 TTS 分流**：`session-manager.ts` 的 `resolveVoiceConfig` 对 `custom_*` ID 调 `getVoiceUriByRoleId` 取 URI，走 siliconflow provider；生成前 `_resolveCustomVoiceRoleId` 原子消耗播放配额，耗尽自动 fallback 默认音色。`settings.wxml` 的 `wx:if="item.id==='xiaoxiao'"` 是历史 bug，已移除（曾导致只显示1个内置角色）
19. **会员字段铁律（2026-07-02 教训）**：`users` 表主用字段是 `membership_type` + `membership_expire_date`（**不是** `standard_membership` / `max_membership`）。所有写入路径（redeemCode / consumeQuota / cleanExpiredData / migrate-membership）必须只写主字段。读取侧（checkMembership / voice-manager）会按"主字段→standard→max"顺序兜底识别老会员。详见本文 Database → users 表注释 + 会员判定规则小节。
20. **云函数部署后必须验证**：用 `tcb fn code download <name>` 或 `tcb fn invoke <name>` 确认线上是新版代码再上线。本次 bug 根因之一是 6/24 commit 87e90ff 改了字段名但云函数没部署，6/29 后又再次重写时仍未部署，导致老会员资格不显示。**云函数改动后立即 `tcb fn code update` + `tcb fn log` 验证日志含新版本标记**。