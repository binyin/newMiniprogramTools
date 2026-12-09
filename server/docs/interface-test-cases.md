# saygoodlight 服务端接口测试用例

| 项目 | 内容 |
| --- | --- |
| 适用服务 | `server/`（NestJS 12 + TypeORM + MySQL 8 + Redis 7） |
| 适用客户端 | `packages/saygoodlight` |
| 文档版本 | v1.0 |
| 编写日期 | 2026-12-09 |
| 代码基线 | 服务端 Task 15 完成（`26663dc`） |
| 测试范围 | HTTP 接口、定时任务、迁移脚本、跨模块集成 |
| 不在范围 | 微信开发者工具真机 UI、第三方 Edge TTS / 硅基流动 / 百度 ASR 的可用性 SLA |

> 本文按“功能点 → 接口映射 → 接口用例”组织。第 1 章回答“有哪些功能”，第 2 章回答“功能落在哪个接口”，第 3 章回答“每个接口怎么测、预期是什么”。第 4 章给出执行顺序、通过标准和自动化追溯。

---

## 1. 功能点清单（按模块）

优先级定义：

- **P0**：核心链路，失败即阻断发布。
- **P1**：重要边界、安全或体验，失败需当版修复。
- **P2**：低频或可降级，允许带缺陷发布但必须登记。

自动化标记：

- **AUTO**：已有 Vitest 单元/集成自动化覆盖。
- **E2E**：已有真实 MySQL/Redis 的集成测试覆盖。
- **MANUAL**：需要人工构造环境或第三方状态，当前无自动化。

### 1.1 基础设施与安全（SYS）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| SYS-01 | 环境变量校验 | 启动时校验 `AES_SHARED_KEY` 为 64 位 hex、`ADMIN_TOKEN` ≥16 位；缺失即失败 | P0 | AUTO |
| SYS-02 | 客户端密钥加解密 | AES-256-CBC，服务端与客户端手写实现逐字节互通 | P0 | AUTO |
| SYS-03 | 服务端密文存储 | `mini_apps.app_secret_enc` 使用 AES-256-GCM，输出 `iv‖tag‖ciphertext` | P0 | AUTO |
| SYS-04 | 多租户隔离 | 所有业务查询按 `app_id` 隔离；同一 token 跨 appId 解析必须为 null | P0 | AUTO/E2E |
| SYS-05 | 结构化日志 | 统一字段 `where/what/context/result/error`；密钥、`session_key` 不落日志 | P1 | AUTO/MANUAL |
| SYS-06 | 业务日 | 固定 `Asia/Shanghai`；禁止 `toISOString().slice(0,10)` | P0 | AUTO |
| SYS-07 | 限流 | 窗口计数 + 可选锁定；键为 `rl:{appId}:{scope}:{id}`，应用间隔离 | P0 | AUTO |
| SYS-08 | 统一错误信封 | 成功 `{code:0,...}`；失败 `{code,error}`；429 必带 `retry_after` | P0 | AUTO/E2E |
| SYS-09 | 数据模型 | 12 张业务表、唯一键/索引/列类型与迁移一致、无外键 | P0 | AUTO |
| SYS-10 | 健康检查 | DB/Redis 任一异常只返回 `degraded`，HTTP 仍 200 | P0 | AUTO/E2E |

### 1.2 登录与鉴权（AUTH）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| AUTH-01 | X-App-Id 必填 | 缺失或空白返回 400 `缺少 X-App-Id`，且不消耗登录限流 | P0 | AUTO/E2E |
| AUTH-02 | 登录限流 | 按 IP 20 次/60 秒，超限 429 `code:429` + `retry_after` | P1 | AUTO |
| AUTH-03 | code 必填 | 缺失/空白返回 400 `缺少 code` | P0 | AUTO |
| AUTH-04 | 微信 code 换 openid | 调 `jscode2session`，5 秒超时；响应绝不包含 `session_key` | P0 | AUTO/E2E |
| AUTH-05 | 应用启用校验 | `mini_apps` 不存在或 `enabled≠1` → 403 `应用未启用` | P0 | AUTO/E2E |
| AUTH-06 | 自动建用户 | 首次登录创建用户，写入业务日与 `default_daily_quota`（缺省 5） | P0 | AUTO |
| AUTH-07 | 单活 token | 每次登录签发新 token，旧 token 立即失效；TTL 取 `token_expire_hours`（缺省 24h） | P0 | AUTO |
| AUTH-08 | token 解析 | token 无效/过期返回 null；跨 appId 返回 null；用户被删返回 null | P0 | AUTO |
| AUTH-09 | 微信错误映射 | 40029→400、45011→429、40226→403、-1→502、未知→500 | P1 | AUTO |

### 1.3 配置（CFG）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| CFG-01 | 单键读取 | `?key=xxx` 返回标量 `{code:0,config:值}` | P0 | AUTO/E2E |
| CFG-02 | 多键读取 | `?keys=a,b` 返回对象，并还原 number/boolean/字符串类型 | P0 | AUTO/E2E |
| CFG-03 | 缺参/缺键 | 无 `key`/`keys` → 400；单键不存在 → 200 `config:null` | P1 | AUTO |
| CFG-04 | 配置缓存 | 读取命中 Redis；管理端写配置后删缓存，下一次读为新值 | P1 | AUTO |

### 1.4 用户与会员（USR）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| USR-01 | 用户概览 | 返回 `allowed/reason?/membership_type/expire_date/daily_quota/remaining_quota` | P0 | AUTO/E2E |
| USR-02 | 会员派生 | 有效会员才返回 `membership_type:1` 与 ISO 到期日；过期会员按免费用户返回 | P0 | AUTO |
| USR-03 | 配额取值 | 免费用户取 `default_daily_quota`（缺省 5）；会员取 `member_daily_quota`（缺省 999） | P0 | AUTO |
| USR-04 | 跨天重置 | 业务日变化时先原子重置为配额值，再返回剩余额度 | P0 | AUTO |
| USR-05 | 用户不存在 | 404 `code:-3,error:用户不存在` | P1 | AUTO |

### 1.5 额度扣减（QUOTA）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| QUO-01 | 原子扣减 | 单条 UPDATE 同时处理跨天重置与 `daily_quota>0`，不先查后写 | P0 | AUTO/E2E |
| QUO-02 | 额度耗尽 | 影响 0 行 → 403 `code:-1,error:今日额度已用完` | P0 | AUTO/E2E |
| QUO-03 | 剩余回显 | 成功后返回更新后的 `remaining_quota`、配额值 `daily_quota`、派生 `membership_type` | P0 | AUTO |
| QUO-04 | 用量审计 | 成功写 `daily_usage`：`story_count+1`，`usage_details` 追加 `{prompt(≤20字),createdAt}` | P1 | AUTO |
| QUO-05 | 并发不超扣 | N 个并发只允许 `daily_quota` 个成功，终态不为负 | P0 | E2E |
| QUO-06 | 跨天扣减 | 跨天首次 consume 按配额值重置后扣 1 | P0 | AUTO |
| QUO-07 | 会员配额 | 有效会员按会员配额；过期会员按免费配额 | P0 | AUTO |
| QUO-08 | 审计失败降级 | `daily_usage` 写失败只 warn，不影响扣减成功 | P1 | AUTO |

### 1.6 密钥下发（KEY）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| KEY-01 | LLM provider 选择 | 仅 `deepseek`/`siliconflow`，缺省 `siliconflow` | P0 | AUTO/E2E |
| KEY-02 | LLM 密文格式 | 明文为裸 key；返回 `encryptedKey/iv/keyPrefix`，`keyPrefix` 取前 6 位 | P0 | AUTO/E2E |
| KEY-03 | 非法 provider | 400 `code:-1,error:不支持的 provider` | P1 | AUTO |
| KEY-04 | 百度 ASR 密文 | 明文为 `JSON.stringify({appid,apiKey,secretKey})`，appid 明文回传 | P0 | AUTO/E2E |
| KEY-05 | 密钥安全 | 仅从配置读取；响应/日志不出现完整 key 或密文 | P0 | AUTO/MANUAL |

### 1.7 语音合成（TTS）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| TTS-01 | 鉴权 | 未登录 401，不触达上游 | P0 | AUTO/E2E |
| TTS-02 | 空文本 | 400 `text 不能为空` | P0 | AUTO |
| TTS-03 | 文本上限 | 超过 160 字 → 400 `文本过长，请分段合成` | P0 | AUTO |
| TTS-04 | 默认参数 | voice 缺省 `zh-CN-XiaoxiaoNeural`，speed 缺省 1.0；rate 四舍五入为整数百分比 | P1 | AUTO |
| TTS-05 | 音频响应 | 成功 HTTP 200、`Content-Type: audio/mpeg`、长度为真实音频字节数 | P0 | AUTO/E2E |
| TTS-06 | 双层限流 | openid 60/分、IP 120/分，超限 429 + `retry_after` | P1 | AUTO |
| TTS-07 | 上游异常 | 上游失败/空音频 → 502 `语音合成服务繁忙，请重试`；上游 429 → 502 `排队人数较多，请稍后再试` | P1 | AUTO |

### 1.8 自定义音色（VOICE）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| VOICE-01 | 角色列表 | 按 `created_at DESC` 返回本人角色、`current`、配置上限 `limit` | P0 | AUTO/E2E |
| VOICE-02 | 上传角色 | multipart `file+name+text`，文件 ≤10MB；返回 `voiceUri/id/name/preview_text` | P0 | AUTO/MANUAL |
| VOICE-03 | 角色名校验 | trim 后：含中文 ≤8 字，否则 ≤20 字符；空名 → `请输入角色名称` | P0 | AUTO |
| VOICE-04 | 角色数量上限 | 达到 `custom_role_limit`（缺省 5）→ 403 `已达到角色数量上限`，不调用上游 | P0 | AUTO |
| VOICE-05 | 上游/落库失败 | 上游失败 → 502 且透传 message；落库失败尽力删除上游孤儿音色 | P1 | AUTO |
| VOICE-06 | 删除角色 | 仅本人角色；成功 200 `{code:0}`，不存在/非本人 404 | P0 | AUTO |
| VOICE-07 | 声纹同意 | 查询 `revoked_at IS NULL`；记录幂等，重复调用返回同一 `grantedAt` | P0 | AUTO |
| VOICE-08 | 分享解析 | 需登录；按 `voiceId + fromOpenid` 找角色；格式错 400，找不到 404 | P0 | AUTO |
| VOICE-09 | 32 位 hex 契约 | 音色 id 必须是 32 位 hex，跨分享链接稳定传递 | P0 | AUTO |

### 1.9 兑换码（REDEEM）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| RED-01 | 码格式校验 | 长度 12、字符集不含 0/1/I/O、实例 ID + 8 位主体 + 2 位校验位 | P0 | AUTO |
| RED-02 | 兑换成功 | 到期日 = `max(现有到期, now) + TYPE_DAYS[type]`；返回 `message/membership_type/expire_date` | P0 | AUTO/E2E |
| RED-03 | 不动额度 | 兑换只改会员字段，不改 `daily_quota` / `daily_quota_date` | P0 | AUTO/E2E |
| RED-04 | 失败文案 | 格式错/不存在/本人已用/他人已用/已过期 5 条精确文案 | P0 | AUTO/E2E |
| RED-05 | 事务原子性 | 码锁定、会员延长、码置已用在同一事务；任一步失败全部回滚 | P0 | AUTO |
| RED-06 | 双层限流 | IP 5/60s、openid 3/60s，超限锁定 600s，429 + `retry_after:600` | P1 | AUTO/E2E |
| RED-07 | 审计留痕 | 成功写 `membership_history`，成功/失败写 `code_audit_logs`，审计失败不阻断 | P1 | AUTO |
| RED-08 | 批量发码 | 同批共用实例 ID，`batch_{ts}_{8hex}`，按 `code` 幂等 | P1 | AUTO/E2E |

### 1.10 分享奖励（SHARE）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| SHR-01 | 参数校验 | `shareId` 16-64 且 `[A-Za-z0-9_-]`；`fromOpenid` ≥20；`voiceId` 可选 32 hex | P0 | AUTO |
| SHR-02 | 首次领取 | 分享方 +bonus，接收方 +bonus，`isNewReceiver:true` | P0 | AUTO/E2E |
| SHR-03 | 防重放 | 同一 `shareId` 第二次 → 409 `code:-4,error:已领取`，双方不再加 | P0 | AUTO/E2E |
| SHR-04 | 接收方只发一次 | 用 `received_share_reward_at IS NULL` 条件 UPDATE；并发不同 shareId 只有一个 `toAdded>0` | P0 | AUTO/E2E |
| SHR-05 | 分享方缺失 | 分享方用户不存在只 warn，不阻断，`fromAdded:0`，接收方照发 | P1 | AUTO |
| SHR-06 | 字段落库 | `prompt` 截 40 字；空 `voiceUri/voiceId` 存 null；接收方只信 token | P1 | AUTO |
| SHR-07 | bonus 配置 | 读 `system_config.share_reward_bonus`；缺失/非法 → warn + 5 | P1 | AUTO |

### 1.11 客户端日志（LOG）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| LOG-01 | 鉴权可选 | 无 token、无效 token 均按匿名收；有效 token 归属 openid | P0 | AUTO/E2E |
| LOG-02 | body 兼容 | 支持数组、`{logs:[...]}`、单对象三种形态 | P1 | AUTO |
| LOG-03 | 条目校验 | 非法 level / 缺 module/action/timestamp 的条目跳过，不整批失败 | P0 | AUTO |
| LOG-04 | 字段归一 | module/action trim 后截 64；context 缺省 `{}`、error 缺省 null、client_info 缺省 `{}` | P1 | AUTO |
| LOG-05 | 保留期 | `expire_at` 整批 = now + 30 天 | P1 | AUTO |
| LOG-06 | 双层限流 | IP 300/60s 无条件；openid 100/60s（仅登录时）；超限 429 | P1 | AUTO |
| LOG-07 | 身份不可伪造 | body 自报 openid 永远忽略，只用 token | P0 | AUTO |

### 1.12 管理端（ADMIN）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| ADM-01 | 管理鉴权 | 只认 `X-Admin-Token`；缺失/错误 403，不得 401 | P0 | AUTO/E2E |
| ADM-02 | 统计 | `?appId=` 必填；users/members 按 appId，codes/unusedCodes 全表 | P0 | AUTO/E2E |
| ADM-03 | 日志查询 | appId/level 可选，`created_at DESC`，page 默认 1，pageSize 默认 50/上限 200 | P1 | AUTO |
| ADM-04 | 修改配置 | `PUT /config/:key?appId=` body `{value}`；写库并清缓存 | P1 | AUTO |
| ADM-05 | 批量发码 | type 仅 MONTH/QUARTER/YEAR，count 1-1000，支持 `expiredAt` | P0 | AUTO |
| ADM-06 | 查询兑换码 | 按 batchId/status 过滤，返回 `total/used/unused/items` | P1 | AUTO |
| ADM-07 | 参数边界 | 非法数字回落默认；page<1→1；pageSize>200→200 | P2 | AUTO |

### 1.13 定时清理（OPS）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| OPS-01 | 调度时区 | 每日 03:00 `Asia/Shanghai` 执行，不是 UTC 03:00 | P0 | AUTO/MANUAL |
| OPS-02 | 四类清理 | `client_logs`、`code_audit_logs`、过期未用兑换码、过期会员；每批 500 循环 | P0 | AUTO |
| OPS-03 | 会员降级 | 过期会员置 `membership_type=0`、`membership_expire_date=NULL`，不动额度 | P0 | AUTO |
| OPS-04 | 故障隔离 | 任一清理任务失败只记 error，不影响其余任务，`runOnce` 不抛 | P0 | AUTO |

### 1.14 存量迁移（MIG）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| MIG-01 | 配置缺失提示 | 缺 TCB 环境变量或 SDK 时 exit 1，中文提示，不打印堆栈 | P1 | AUTO |
| MIG-02 | 字段映射 | 兼容 Date/ISO/数字/`{$date}`；会员取未来最大到期；tencent→deepseek | P0 | AUTO |
| MIG-03 | 幂等迁移 | users 按 `(app_id,openid)` upsert；配置/码/分享/同意按自然键；无唯一键表查重 | P0 | AUTO |
| MIG-04 | 对账 | 用户数、会员数、兑换码数、`SUM(daily_quota)` 四项差值非 0 → exit 1 | P0 | AUTO |
| MIG-05 | 不迁数据 | `auth_tokens`/`code_rate_limits` 不迁；`client_logs` 默认跳过，`--include-logs` 才迁 | P1 | AUTO |

### 1.15 端到端（E2E）

| 编号 | 功能点 | 规则/说明 | 优先级 | 自动化 |
| --- | --- | --- | --- | --- |
| E2E-01 | 登录链路 | 无 appId 400；登录成功含 token；受保护端点无 token 401 | P0 | E2E |
| E2E-02 | 全端点冒烟 | 登录后依次走 config/users/quota/keys/logs/voices/admin 全链路 | P0 | E2E |
| E2E-03 | 并发额度 | 20 并发只成功 5 次，终态 `daily_quota=0` 不为负 | P0 | E2E |
| E2E-04 | 前置数据 | E2E 依赖 `migration:run && seed` 的默认配置，缺种子会误报 | P1 | E2E |

---

## 2. 功能点与接口映射

统一前缀：`/api/v1`。鉴权列含义：

- **公开**：无需 token，但多数仍需 `X-App-Id`。
- **登录**：`Authorization: Bearer <token>` + `X-App-Id`。
- **管理**：`X-Admin-Token`（同时 `@Public` 放行全局用户鉴权）。

### 2.1 HTTP 端点索引

| # | 方法 | 路径 | 鉴权 | 对应功能点 | 现有自动化 |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/health` | 公开 | SYS-10 | `health.controller.spec.ts`、E2E |
| 2 | POST | `/auth/login` | 公开 + X-App-Id | AUTH-01~09 | `auth.service.spec.ts`、`auth.e2e-spec.ts` |
| 3 | GET | `/config` | 公开 + X-App-Id | CFG-01~04 | `config.service.spec.ts`、E2E |
| 4 | POST | `/logs` | 公开（Bearer 可选） | LOG-01~07 | `logs.controller.spec.ts`、`logs.service.spec.ts`、E2E |
| 5 | GET | `/users/me` | 登录 | USR-01~05 | `users.service.spec.ts`、E2E |
| 6 | POST | `/quota/consume` | 登录 | QUO-01~08 | `quota.service.spec.ts`、`concurrency.e2e-spec.ts` |
| 7 | POST | `/keys/llm` | 登录 | KEY-01~03、KEY-05 | `keys.service.spec.ts`、E2E |
| 8 | POST | `/keys/asr/baidu` | 登录 | KEY-04~05 | `keys.service.spec.ts`、E2E |
| 9 | POST | `/tts/edge` | 登录 | TTS-01~07 | `edge-tts.service.spec.ts`、`tts.controller.spec.ts` |
| 10 | GET | `/voices` | 登录 | VOICE-01、VOICE-09 | `voices.service.spec.ts`、E2E |
| 11 | POST | `/voices` | 登录 | VOICE-02~05、VOICE-09 | `voices.service.spec.ts`、MANUAL |
| 12 | DELETE | `/voices/:id` | 登录 | VOICE-06、VOICE-09 | `voices.service.spec.ts`、MANUAL |
| 13 | GET | `/voices/consent` | 登录 | VOICE-07 | `voices.service.spec.ts`、E2E |
| 14 | POST | `/voices/consent` | 登录 | VOICE-07 | `voices.service.spec.ts`、MANUAL |
| 15 | GET | `/voices/shared/:voiceId` | 登录 | VOICE-08~09 | `voices.service.spec.ts`、MANUAL |
| 16 | POST | `/redeem` | 登录 | RED-01~07 | `redeem.service.spec.ts`、MANUAL |
| 17 | POST | `/shares/claim` | 登录 | SHR-01~07 | `shares.service.spec.ts`、MANUAL |
| 18 | GET | `/admin/stats` | 管理 | ADM-02 | `admin.service.spec.ts`、E2E |
| 19 | GET | `/admin/logs` | 管理 | ADM-03 | `admin.service.spec.ts`、MANUAL |
| 20 | PUT | `/admin/config/:key` | 管理 | ADM-04 | `admin.service.spec.ts`、MANUAL |
| 21 | POST | `/admin/redeem-codes` | 管理 | ADM-05、RED-08 | `admin.service.spec.ts`、MANUAL |
| 22 | GET | `/admin/redeem-codes` | 管理 | ADM-06 | `admin.service.spec.ts`、MANUAL |

### 2.2 非 HTTP 功能映射

| 功能点 | 入口 | 说明 |
| --- | --- | --- |
| SYS-01 | `src/common/config/env.schema.ts` | 进程启动时校验环境变量 |
| SYS-02/03 | `src/common/crypto/crypto.service.ts` | 纯函数 + `CryptoService` |
| SYS-06 | `src/common/time/business-day.ts` | `getBusinessDate` / `getBusinessDayStart` |
| SYS-07 | `src/common/rate-limit/rate-limit.service.ts` | 所有限流端点的底层 |
| SYS-09 | `src/database/migrations/*`、`src/**/entities/*` | 迁移与实体一致性 |
| OPS-01~04 | `src/modules/ops/cleanup.service.ts` | `@Cron('0 0 3 * * *', {timeZone:'Asia/Shanghai'})` |
| MIG-01~05 | `src/scripts/migrate-from-tcb*.ts`、`reconcile.ts` | `npm run migrate:tcb` / `reconcile` |
| RED-08 | `src/scripts/generate-codes.ts` | `npm run codes:generate` |

---

## 3. 接口测试说明

### 3.1 通用约定

#### 3.1.1 测试环境

```bash
cd server
docker compose up -d mysql redis
npm run migration:run
npm run seed
PORT=3011 node dist/main.js
```

- 本机 MySQL：`127.0.0.1:13306`，Redis：`127.0.0.1:16379`。
- 测试基址：`http://127.0.0.1:3011/api/v1`（宿主 3000 常被占用，统一用 3011）。
- 测试 appId：`wx7101ac8682147df6`。
- 管理 token 取自 `server/.env` 的 `ADMIN_TOKEN`。
- 每次限流类用例前清理：`redis-cli --scan --pattern 'rl:*' | xargs -r redis-cli del`。

#### 3.1.2 请求头

| 头 | 使用场景 |
| --- | --- |
| `Content-Type: application/json` | JSON 请求 |
| `X-App-Id: wx7101ac8682147df6` | 除 `/health` 外的所有端点 |
| `Authorization: Bearer <token>` | 登录态端点 |
| `X-Admin-Token: <ADMIN_TOKEN>` | 管理端 |

#### 3.1.3 响应与状态码

| HTTP | body | 语义 |
| --- | --- | --- |
| 200 | `{code:0,...}` | 成功；TTS 为 `audio/mpeg` 二进制 |
| 400 | `{code:-1,error}` | 参数/格式/业务校验失败 |
| 401 | `{code:-2,error:'token 无效或已过期'}` | 缺 token / token 失效 |
| 403 | `{code:-1,error}` | 应用未启用、额度耗尽、角色上限、管理鉴权失败 |
| 404 | `{code:-3,error}` | 用户/音色等资源不存在 |
| 409 | `{code:-4,error:'已领取'}` | 分享重复领取 |
| 429 | `{code:429,error,retry_after}` | 限流；`retry_after` 为秒 |
| 500 | `{code:-1,error:'服务异常'}` | 未捕获异常，不返回堆栈 |
| 502 | `{code:-1,error}` | 微信/Edge TTS/硅基流动上游失败 |

#### 3.1.4 测试数据原则

- 登录用户统一使用 `o_test_<场景>_<序号>` 形式，便于清理。
- 需要固定额度/会员状态时，直接 SQL 更新 `users`，不要依赖接口累积。
- 每个用例结束清理：用户、`daily_usage`、`share_records`、`redeem_codes`、`voice_*`、`client_logs`、Redis `auth:*` / `rl:*`。
- 第三方密钥测试使用 `.env` 的 smoke 值；真实上传/合成只做 P2 冒烟，不纳入每次 CI。

---

### 3.2 健康检查

#### GET `/health`

**目的**：验证进程、MySQL、Redis 探针；探针失败不得让容器编排误杀。

```bash
curl -s http://127.0.0.1:3011/api/v1/health
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-HLT-001 | P0 | MySQL、Redis 正常 | 200 `{status:"ok",db:"ok",redis:"ok",uptime:≥0}` |
| TC-HLT-002 | P0 | 停止 MySQL 容器 | 200 `{status:"degraded",db:"error",redis:"ok"}`，不得 5xx |
| TC-HLT-003 | P0 | 停止 Redis 容器 | 200 `{status:"degraded",db:"ok",redis:"error"}` |
| TC-HLT-004 | P1 | 探针挂起 | 2 秒超时后返回 `degraded`，端点不被拖死 |
| TC-HLT-005 | P1 | 不带 `X-App-Id` | 仍 200（健康检查完全公开） |

---

### 3.3 登录

#### POST `/auth/login`

**目的**：微信 code 换 openid、建用户、签发单活 token。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -d '{"code":"<wx.login 返回的 code>"}'
```

成功响应：

```json
{
  "code": 0,
  "openid": "o_xxx",
  "token": "64位hex",
  "expires": "2026-12-10T08:00:00.000Z",
  "expires_timestamp": 1765353600000,
  "isNewUser": true
}
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-AUTH-001 | P0 | 不传 `X-App-Id` | 400 `{code:-1,error:"缺少 X-App-Id"}`，不消耗限流 |
| TC-AUTH-002 | P0 | 传 `X-App-Id`，body 缺 code | 400 `{code:-1,error:"缺少 code"}` |
| TC-AUTH-003 | P0 | 合法 code，首次用户 | 200，`isNewUser:true`，DB 新增用户，`daily_quota=5`、`daily_quota_date=业务日` |
| TC-AUTH-004 | P0 | 同一用户再次登录 | 200，`isNewUser:false`，新旧 token 不同，旧 token 立即 401 |
| TC-AUTH-005 | P0 | 响应与日志检查 | 绝不含 `session_key`；日志不含 code/token 明文 |
| TC-AUTH-006 | P0 | 未知 appId | 403 `{code:-1,error:"应用未启用"}` |
| TC-AUTH-007 | P1 | 同一 IP 连续 21 次 | 第 21 次 429 `{code:429,retry_after}` |
| TC-AUTH-008 | P1 | 微信返回 40029 | 400 `{code:-1,error:"登录凭证无效，请重试"}` |
| TC-AUTH-009 | P1 | 微信返回 45011 | 429 `{code:429,error:"登录请求过于频繁，请稍后再试",retry_after:30}` |
| TC-AUTH-010 | P1 | 微信返回 40226 | 403 `{code:-1,error:"账号存在风险，请联系客服"}` |
| TC-AUTH-011 | P1 | 微信超时/网络错误 | 502 `{code:-1,error:"微信服务繁忙，请稍后再试"}` |
| TC-AUTH-012 | P0 | 用 appId A 的 token 请求 appId B | 401，跨租户不可解析 |

---

### 3.4 配置读取

#### GET `/config`

**目的**：客户端启动拉取配置；支持单键与多键。

```bash
# 单键
curl -s 'http://127.0.0.1:3011/api/v1/config?key=custom_role_limit' \
  -H 'X-App-Id: wx7101ac8682147df6'

# 多键
curl -s 'http://127.0.0.1:3011/api/v1/config?keys=llm_base_url,llm_model,custom_role_limit' \
  -H 'X-App-Id: wx7101ac8682147df6'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-CFG-001 | P0 | `?key=custom_role_limit` | 200 `{code:0,config:5}`，是标量不是对象 |
| TC-CFG-002 | P0 | `?keys=...` | 200 `{code:0,config:{...}}`，数字/布尔恢复原类型 |
| TC-CFG-003 | P1 | `?key=not_exists` | 200 `{code:0,config:null}` |
| TC-CFG-004 | P1 | `?keys=a,not_exists` | 200，对象中不出现 `not_exists` 键 |
| TC-CFG-005 | P1 | 无 `key`/`keys` | 400 `{code:-1,error:"缺少 key 或 keys 参数"}` |
| TC-CFG-006 | P0 | 不传 `X-App-Id` | 400 `{code:-1,error:"缺少 X-App-Id"}` |
| TC-CFG-007 | P1 | 连续读两次 | 第二次命中 Redis；DB 配置被管理端修改后缓存失效，读到新值 |

---

### 3.5 用户概览

#### GET `/users/me`

**目的**：客户端权威会员状态与当日剩余额度。

```bash
curl -s http://127.0.0.1:3011/api/v1/users/me \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-USR-001 | P0 | 免费用户 `daily_quota=3`、日期为今天 | 200 `{code:0,allowed:true,membership_type:0,expire_date:null,daily_quota:5,remaining_quota:3}` |
| TC-USR-002 | P0 | `daily_quota=0` | 200 `allowed:false`，`reason:"今日额度已用完"` |
| TC-USR-003 | P0 | `daily_quota_date=昨天`、额度 0 | 先重置为 5，返回 `remaining_quota:5`、`allowed:true` |
| TC-USR-004 | P0 | 有效会员，到期 2030 | `membership_type:1`、`expire_date` 为 ISO、`daily_quota:999` |
| TC-USR-005 | P0 | 过期会员，库内 type=1 | 按免费用户：`membership_type:0`、`expire_date:null`、`daily_quota:5` |
| TC-USR-006 | P1 | 用户被删除但 token 仍在 | 401 `{code:-2,error:"token 无效或已过期"}`（鉴权层先拦截；service 的 404 由单测覆盖） |
| TC-USR-007 | P0 | 不带 Bearer | 401 `{code:-2,error:"token 无效或已过期"}` |

---

### 3.6 额度扣减

#### POST `/quota/consume`

**目的**：原子扣减一次额度，并写用量审计。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/quota/consume \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -d '{"storyId":"story_001","prompt":"今天讲一个关于勇气的小故事"}'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-QUO-001 | P0 | 免费用户剩余 5 | 200 `{code:0,remaining_quota:4,membership_type:0,daily_quota:5}` |
| TC-QUO-002 | P0 | 剩余 0 | 403 `{code:-1,error:"今日额度已用完"}`，额度仍 0 |
| TC-QUO-003 | P0 | 前一天日期、剩余 0 | 200，跨天重置为 5 后扣 1 → `remaining_quota:4` |
| TC-QUO-004 | P0 | 有效会员、剩余 0 | 200，按会员配额 999 重置后扣 1 |
| TC-QUO-005 | P1 | `prompt` 300 字 | 200；`daily_usage.usage_details` 中 prompt 截 20 字 |
| TC-QUO-006 | P0 | 20 个并发请求，初始 5 | 恰 5 个 200、15 个 403；终态 `daily_quota=0`，不为负 |
| TC-QUO-007 | P1 | 同一天连续扣 5 次 | `remaining_quota` 依次 4/3/2/1/0，第 6 次 403 |
| TC-QUO-008 | P1 | `daily_usage` 写失败（模拟） | 扣减仍成功；仅 warn 日志 |
| TC-QUO-009 | P1 | 用户不存在（token 仍有效） | 401 `{code:-2,error:"token 无效或已过期"}`；service 直调的 404 由单测覆盖 |

---

### 3.7 密钥下发

#### POST `/keys/llm`

**目的**：下发 AES-CBC 加密的 LLM key，客户端本地解密后直连第三方。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/keys/llm \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -d '{"provider":"deepseek"}'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-KEY-001 | P0 | `provider=deepseek` | 200 `{code:0,encryptedKey,iv,keyPrefix}`；用共享 key 解出与 `DEEPSEEK_API_KEY` 逐字节相同 |
| TC-KEY-002 | P0 | 不传 provider | 默认 `siliconflow`，返回对应 key |
| TC-KEY-003 | P1 | `provider=hunyuan` | 400 `{code:-1,error:"不支持的 provider"}` |
| TC-KEY-004 | P1 | `keyPrefix` 长度 | 6 位、无省略号，不泄露完整 key |
| TC-KEY-005 | P0 | 不带 Bearer | 401，不返回任何密钥 |

#### POST `/keys/asr/baidu`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-KEY-006 | P0 | 正常请求 | 200 `{code:0,encrypted,iv,appid}`；解密并 `JSON.parse` 得 `{appid,apiKey,secretKey}`，与 `.env` 一致 |
| TC-KEY-007 | P0 | appid 比对 | 响应明文 `appid` 与密文内 appid 相同 |
| TC-KEY-008 | P0 | 不带 Bearer | 401 |

---

### 3.8 语音合成

#### POST `/tts/edge`

**目的**：服务端代理 Edge TTS，成功直接返回 MP3 二进制。

```bash
curl -s -D /tmp/tts.headers -o /tmp/tts.mp3 \
  -X POST http://127.0.0.1:3011/api/v1/tts/edge \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -d '{"text":"你好，这是一次接口验证。","voice":"zh-CN-XiaoxiaoNeural","speed":1.0}'
file /tmp/tts.mp3
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-TTS-001 | P0 | 合法文本 | HTTP 200；`Content-Type: audio/mpeg`；`Content-Length` 等于实际字节；`file` 识别为 MPEG 音频 |
| TC-TTS-002 | P0 | `text=""` | 400 `{code:-1,error:"text 不能为空"}` |
| TC-TTS-003 | P0 | 161 个字符 | 400 `{code:-1,error:"文本过长，请分段合成"}` |
| TC-TTS-004 | P1 | 不传 voice/speed | 使用默认音色，成功返回音频 |
| TC-TTS-005 | P1 | `speed=1.5` / `0.5` / `1.234` | SSML rate 分别为 `+50%` / `-50%` / `+23%` |
| TC-TTS-006 | P1 | 同一 openid 连续 61 次 | 第 61 次 429 `{code:429,retry_after}` |
| TC-TTS-007 | P1 | 同一 IP、轮换多个 openid 共 121 次 | 第 121 次 429；单用户场景会先触发 openid 60/分，不能用于验证 IP 层 |
| TC-TTS-008 | P1 | 上游异常/空音频 | 502 `{code:-1,error:"语音合成服务繁忙，请重试"}`，不得 200 空 body |
| TC-TTS-009 | P0 | 不带 Bearer | 401，且不触达上游 |

---

### 3.9 音色管理

#### GET `/voices`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-001 | P0 | 新用户 | 200 `{code:0,voices:[],current:0,limit:5}` |
| TC-VOICE-002 | P0 | 插入 2 个角色 | 按 `created_at DESC` 返回；每项含 `id/name/siliconflow_uri/created_at` |
| TC-VOICE-003 | P1 | 配置 `custom_role_limit=3` | `limit:3`；不返回其他用户角色 |
| TC-VOICE-004 | P0 | 不带 Bearer | 401 |

#### POST `/voices`（multipart）

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/voices \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -F 'file=@sample.mp3;type=audio/mpeg' \
  -F 'name=小晓' \
  -F 'text=你好，我是小晓'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-005 | P0 | 合法文件+名称+文本 | 200 `{code:0,voiceUri,id,name,preview_text}`；`id` 匹配 `/^[a-f0-9]{32}$/i` |
| TC-VOICE-006 | P0 | 缺文件 | 400 `{code:-1,error:"音频数据缺失"}` |
| TC-VOICE-007 | P0 | 有文件但缺 name 或 text | 400 `{code:-1,error:"参数缺失"}` |
| TC-VOICE-008 | P0 | 9 个汉字名 | 400 `{code:-1,error:"角色名称最多8个汉字"}` |
| TC-VOICE-009 | P0 | 21 个英文字符名 | 400 `{code:-1,error:"角色名称最多20个字符"}` |
| TC-VOICE-010 | P1 | 空名/纯空格 | 400 `{code:-1,error:"请输入角色名称"}` |
| TC-VOICE-011 | P0 | 已有 5 个角色再上传 | 403 `{code:-1,error:"已达到角色数量上限"}`，不调用硅基流动 |
| TC-VOICE-012 | P1 | 上游 key 无效 | 502 `{code:-1,error:"上传失败: <上游 message>"}`，不写角色 |
| TC-VOICE-013 | P1 | 文件 >10MB | 请求被拒绝，不产生角色（按 413/400 记录实际行为） |

#### DELETE `/voices/:id`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-014 | P0 | 删除本人角色 | 200 `{code:0}`，不得 204；DB 行删除，写 `deleteVoice` 审计 |
| TC-VOICE-015 | P0 | 删除他人角色/不存在 id | 404 `{code:-3,error:"音色不存在"}` |
| TC-VOICE-016 | P1 | 上游删除失败 | 仅 warn，不影响本地删除成功 |
| TC-VOICE-017 | P0 | 不带 Bearer | 401 |

#### GET `/voices/consent`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-018 | P0 | 新用户 | 200 `{code:0,hasConsent:false}` |
| TC-VOICE-019 | P1 | 已有活跃同意 | 200 `hasConsent:true`；已撤销记录不算 |

#### POST `/voices/consent`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-020 | P0 | body `{consentType:"voice_clone"}` | 200 `{code:0,grantedAt}`；GET 变 true |
| TC-VOICE-021 | P0 | 重复提交 | 200，`grantedAt` 与首次**完全一致**（幂等） |
| TC-VOICE-022 | P1 | 已撤销后重新提交 | 200，原行复活，`grantedAt` 刷新 |
| TC-VOICE-023 | P0 | 缺 `consentType` | 400 `{code:-1,error:"参数缺失"}` |
| TC-VOICE-024 | P1 | `consentType` 超 32 字符 | 400 参数错误 |

#### GET `/voices/shared/:voiceId?fromOpenid=`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-VOICE-025 | P0 | 本人角色、正确 fromOpenid | 200 `{code:0,name,voiceUri}` |
| TC-VOICE-026 | P0 | `voiceId=zzz` | 400 `{code:-1,error:"voiceId 格式错误"}` |
| TC-VOICE-027 | P0 | 缺 `fromOpenid` | 400 `{code:-1,error:"参数缺失"}` |
| TC-VOICE-028 | P0 | 角色不属于 fromOpenid | 404 `{code:-3,error:"音色不存在"}` |
| TC-VOICE-029 | P1 | fromOpenid 对应用户不存在 | 404，不得 500 |

---

### 3.10 兑换码

#### POST `/redeem`

**目的**：兑换会员码；事务内延长会员，不动额度。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/redeem \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -d '{"code":"K6C9VZZHHQ44"}'
```

成功响应：

```json
{
  "code": 0,
  "message": "兑换成功",
  "membership_type": 1,
  "expire_date": "2027-01-08T04:02:59.507Z"
}
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-RED-001 | P0 | 合法未使用码 | 200 成功响应；`users.membership_type=1`、到期日延长；`daily_quota` 不变 |
| TC-RED-002 | P0 | 现有会员未过期，再兑换 | 新到期日 = 现有到期 + 码天数，不是 now + 天数 |
| TC-RED-003 | P0 | 现有到期已过期 | 基线取 now，再 + 码天数 |
| TC-RED-004 | P0 | 格式非法 `abc` | 400 `{code:-1,error:"兑换码格式错误"}`，不进事务、不消耗限流 |
| TC-RED-005 | P0 | 格式合法但不存在 | 400 `{code:-1,error:"兑换码无效或已被使用"}` |
| TC-RED-006 | P0 | 本人已兑换同一码 | 400 `{code:-1,error:"该码已被您兑换过"}` |
| TC-RED-007 | P0 | 他人已兑换 | 400 `{code:-1,error:"兑换码已被使用"}` |
| TC-RED-008 | P0 | 已过期码 | 400 `{code:-1,error:"兑换码已过期"}` |
| TC-RED-009 | P0 | 事务中途失败（模拟） | 会员到期日与码状态均回滚；审计记录失败 |
| TC-RED-010 | P1 | 同一 openid 连续 4 次无效码 | 第 4 次 429 `{code:429,retry_after:600}`；锁定键 TTL 600 |
| TC-RED-011 | P1 | 同一 IP 连续 6 次 | 第 6 次 429；IP 锁定键 TTL 600 |
| TC-RED-012 | P1 | 兑换成功后查库 | `membership_history` 有 `action=redeem`；`code_audit_logs.code_prefix` 形如 `前4****后2` |
| TC-RED-013 | P0 | 用户被删除但 token 仍在 | 401 `{code:-2,error:"token 无效或已过期"}`；service 直调的 404 由单测覆盖，码不被标记已用 |

#### 发码 CLI / 管理端发码

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-RED-014 | P1 | `npm run codes:generate -- --type MONTH --count 3 --days 30` | 输出 inserted=3；3 个 12 位码；同批共用实例 ID；`expired_at=now+30d` |
| TC-RED-015 | P1 | 重复执行同批参数 | 按 code 幂等，不产生重复码 |
| TC-RED-016 | P1 | `--count 0` / `--count 1001` | 参数错误，退出非 0，不写库 |
| TC-RED-017 | P1 | 管理端发码 | 返回 `batchId`（`batch_{ts}_{8hex}`）与 codes；查询接口能按 batchId 查到 |

---

### 3.11 分享奖励

#### POST `/shares/claim`

**目的**：分享落地页领取奖励；唯一约束防重放，接收方只发一次。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/shares/claim \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -H 'Authorization: Bearer <token>' \
  -d '{"shareId":"share_ctrl_000000001","fromOpenid":"o_share_from_0000001","prompt":"分享一段故事","voiceUri":"https://x/a.mp3","voiceId":"0123456789abcdef0123456789abcdef"}'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-SHR-001 | P0 | 首次领取 | 200 `{code:0,fromAdded:5,toAdded:5,isNewReceiver:true}`；双方 `daily_quota` 各 +5 |
| TC-SHR-002 | P0 | 同一 shareId 再领 | 409 `{code:-4,error:"已领取"}`，双方额度不再变 |
| TC-SHR-003 | P0 | 接收方已领过奖励，换新 shareId | 200 `{fromAdded:5,toAdded:0,isNewReceiver:false}`；分享方照加 |
| TC-SHR-004 | P0 | 两个不同 shareId 并发领取 | 只有一个 `toAdded=5`，另一个 `toAdded=0`；接收方只加一次 |
| TC-SHR-005 | P1 | 分享方用户不存在 | 200 `{fromAdded:0,toAdded:5,...}`；只 warn，不阻断 |
| TC-SHR-006 | P0 | `shareId:"short"` | 400 `{code:-1,error:"shareId 格式错误"}` |
| TC-SHR-007 | P0 | `fromOpenid:"x"` | 400 `{code:-1,error:"openid 格式错误"}` |
| TC-SHR-008 | P0 | `voiceId:"zzz"` | 400 `{code:-1,error:"voiceId 格式错误"}` |
| TC-SHR-009 | P1 | prompt 100 字 | 落库 `CHAR_LENGTH(prompt)=40` |
| TC-SHR-010 | P1 | body 伪造 `toOpenid` | 忽略；`share_records.to_user_id` 恒为 token 用户 |
| TC-SHR-011 | P1 | `share_reward_bonus=7` | 双方各 +7；配置缺失/非法回落 5 |
| TC-SHR-012 | P1 | 查询 `share_records` | 唯一键 `(app_id,share_id)` 存在，且只有 1 行 |
| TC-SHR-013 | P0 | 不带 Bearer | 401 |

---

### 3.12 客户端日志

#### POST `/logs`

**目的**：客户端日志上报；鉴权可选，非法条目跳过。

```bash
curl -s -X POST http://127.0.0.1:3011/api/v1/logs \
  -H 'Content-Type: application/json' \
  -H 'X-App-Id: wx7101ac8682147df6' \
  -d '{"logs":[{"level":"INFO","module":"test","action":"smoke","timestamp":"2026-12-09T08:00:00Z","context":{"v":1}}]}'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-LOG-001 | P0 | 匿名 + 1 条合法 | 200 `{code:0,count:1}`；DB `openid=NULL` |
| TC-LOG-002 | P0 | 带有效 token | 200；DB `openid` 为 token 用户 |
| TC-LOG-003 | P0 | 带无效/过期 token | 200 按匿名收，不 401 |
| TC-LOG-004 | P0 | body 自报 `openid:"o_evil"` | 忽略，DB `openid=NULL` |
| TC-LOG-005 | P1 | 数组 / `{logs:[]}` / 单对象 | 三种形态都能解析 |
| TC-LOG-006 | P0 | 1 条合法 + 1 条非法 level | 200 `count:1`，非法条目跳过 |
| TC-LOG-007 | P0 | 全部非法 / 空数组 | 400 `{code:-1,error:"no valid log entries"}` |
| TC-LOG-008 | P1 | module/action 70 字符 | DB 中截断为 64 |
| TC-LOG-009 | P1 | 缺 context/error/client_info | 分别存 `{}` / null / `{}` |
| TC-LOG-010 | P1 | 查 `expire_at` | 约等于 now + 30 天 |
| TC-LOG-011 | P1 | `timestamp` 缺失 | 该条跳过 |
| TC-LOG-012 | P1 | 预置 IP 计数 300 后请求 | 429 `{code:429,retry_after:60}`，不写库 |
| TC-LOG-013 | P1 | 预置 openid 计数 100 后带 token 请求 | 429；匿名不受 openid 层影响 |
| TC-LOG-014 | P0 | 不传 `X-App-Id` | 400 `{code:-1,error:"缺少 X-App-Id"}`，不限流不写库 |

---

### 3.13 管理端

#### 通用鉴权

```bash
curl -s 'http://127.0.0.1:3011/api/v1/admin/stats?appId=wx7101ac8682147df6' \
  -H 'X-Admin-Token: <ADMIN_TOKEN>'
```

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-001 | P0 | 不带 token | 403 `{code:-1,error:"管理端鉴权失败"}`，不得 401 |
| TC-ADM-002 | P0 | 错误 token | 403 同上 |
| TC-ADM-003 | P0 | 正确 token | 200，进入业务逻辑 |

#### GET `/admin/stats`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-004 | P0 | `?appId=...` | 200 `{code:0,users,members,codes,unusedCodes}` |
| TC-ADM-005 | P0 | 缺 appId | 400 `{code:-1,error:"缺少 appId"}` |
| TC-ADM-006 | P1 | 构造 2 个 appId 的用户/码 | users/members 按 appId；codes/unusedCodes 为全表口径 |

#### GET `/admin/logs`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-007 | P1 | 无参数 | `page=1,pageSize=50`，`created_at DESC` |
| TC-ADM-008 | P1 | `appId`/`level` 过滤 | 只返回匹配项；`total` 为过滤后总数 |
| TC-ADM-009 | P1 | `page=0&pageSize=999` | page 归 1，pageSize 截 200 |
| TC-ADM-010 | P2 | `page=abc` | 回落默认值，不 500 |

#### PUT `/admin/config/:key`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-011 | P1 | `?appId=...`，body `{value:6}` | 200 `{code:0}`；公开 `/config` 读到 6 |
| TC-ADM-012 | P1 | 缺 appId | 400 `{code:-1,error:"缺少 appId"}` |
| TC-ADM-013 | P1 | 缺 value | 400 `{code:-1,error:"缺少 value"}` |
| TC-ADM-014 | P1 | 修改后重跑 seed | 配置不被覆盖，仍为新值（非破坏性种子） |

#### POST `/admin/redeem-codes`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-015 | P0 | `{type:"MONTH",count:2}` | 200 `{code:0,batchId,codes:[2 个 12 位码]}` |
| TC-ADM-016 | P1 | 非法 type | 400 `{code:-1,error:"兑换码类型必须是 MONTH/QUARTER/YEAR"}` |
| TC-ADM-017 | P1 | `count=0` / `1001` | 400 `{code:-1,error:"发码数量必须是 1-1000 的整数"}` |
| TC-ADM-018 | P1 | 传 `expiredAt` | 生成码的 `expired_at` 与传入一致 |
| TC-ADM-019 | P1 | 不传 `expiredAt` | 按类型天数顺延 |

#### GET `/admin/redeem-codes`

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-ADM-020 | P1 | `?batchId=...` | 200 `{code:0,total,used,unused,items}`；`total=used+unused` |
| TC-ADM-021 | P1 | `?status=1` | 只统计/返回已使用码 |
| TC-ADM-022 | P1 | 批次超过 200 条 | `items` 最多 200，计数仍为全量 |

---

### 3.14 定时清理（非 HTTP）

**入口**：`CleanupService.runOnce()`；生产由 `@Cron('0 0 3 * * *', {timeZone:'Asia/Shanghai'})` 触发。

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-OPS-001 | P0 | 预置过期/未过期 `client_logs` | 过期删除，未过期保留 |
| TC-OPS-002 | P0 | 预置过期/未过期 `code_audit_logs` | 过期删除，未过期保留 |
| TC-OPS-003 | P0 | 预置过期未用/已用/新码 | 只删「过期且未使用」；已用与新码保留 |
| TC-OPS-004 | P0 | 预置过期会员/有效会员/免费用户 | 过期会员 `membership_type=0`、到期日 NULL；`daily_quota` 不变 |
| TC-OPS-005 | P1 | 600 条待删 | 先删 500 再删 100，循环到 `affectedRows<500` |
| TC-OPS-006 | P0 | 某一任务抛错 | 其余任务继续；`runOnce` 不抛，错误日志带计数 |
| TC-OPS-007 | P0 | 检查 cron 配置 | 时区为 `Asia/Shanghai`，容器 UTC 下仍在北京时间 03:00 执行 |

---

### 3.15 存量迁移与对账（非 HTTP）

| 用例 | 级别 | 前置/输入 | 预期 |
| --- | --- | --- | --- |
| TC-MIG-001 | P1 | 缺 `TCB_ENV_ID` 等 | `node dist/scripts/migrate-from-tcb.js` exit 1，中文提示，无堆栈 |
| TC-MIG-002 | P1 | 缺 `@cloudbase/node-sdk` | exit 1，提示安装命令或改用 `tcb db nosql execute` |
| TC-MIG-003 | P0 | 日期为 Date/ISO/秒/毫秒/`{$date}` | mapper 均归一为 Date；非法值 null |
| TC-MIG-004 | P0 | 三种旧会员到期字段 | 取未来最大值；全过去则 `type=0,expire=null` |
| TC-MIG-005 | P0 | `llm_provider=tencent` | 归一为 `deepseek` |
| TC-MIG-006 | P0 | `redeemed_openid` 能映射/不能映射 | 分别转 `redeemed_user_id` / null |
| TC-MIG-007 | P0 | `__consent_record__` | 只生成 `voice_consents`，不生成角色 |
| TC-MIG-008 | P0 | 重复执行迁移 | 按自然键幂等，不产生重复行 |
| TC-MIG-009 | P0 | 对账四项一致 | `reconcile` exit 0；任一项差值非 0 → exit 1 |
| TC-MIG-010 | P1 | 默认迁移 | 不迁 `auth_tokens`/`code_rate_limits`；`client_logs` 默认跳过 |

---

### 3.16 端到端

**入口**：`npm run test:e2e`。

| 用例 | 级别 | 输入 | 预期 |
| --- | --- | --- | --- |
| TC-E2E-001 | P0 | 不带 `X-App-Id` 登录 | 400 |
| TC-E2E-002 | P0 | 覆盖 `WechatService` 固定 openid 后登录 | 200 含 token；不含 `session_key` |
| TC-E2E-003 | P0 | 持 token 依次调 config/users/quota/keys/logs/voices/admin | 全部预期状态码；`config` 单键为标量、多键为对象 |
| TC-E2E-004 | P0 | 受保护端点不带 token | 401 |
| TC-E2E-005 | P0 | 初始额度 5，20 并发 consume | 5 成功、15 个 403；终态额度 0 |
| TC-E2E-006 | P0 | 未跑 seed 直接 E2E | 用例应明确失败并提示先 `migration:run && seed` |

---

## 4. 执行与验收

### 4.1 执行顺序

1. **静态与单元**：`cd server && npx vitest run`（当前基线 269/269）。
2. **构建**：`npx nest build`。
3. **真实依赖**：`docker compose up -d mysql redis` → `npm run migration:run` → `npm run seed`。
4. **E2E**：`npm run test:e2e`（依赖真实 MySQL/Redis；`fileParallelism:false`）。
5. **手工接口**：按第 3 章 P0 用例逐条执行；P1 每版至少抽测限流、错误文案、跨天、会员过期。
6. **清理**：删除测试用户与业务行、Redis `auth:*`/`rl:*`，恢复被修改的配置。

### 4.2 通过标准

- 所有 P0 用例通过，无阻塞缺陷。
- P1 用例失败必须登记缺陷并给出规避方案；不得静默跳过。
- 自动化基线不得下降：服务端单测 ≥269，E2E 3 个文件 13 条用例全通过。
- 响应体不含 `session_key`、完整 API key、密文密钥或堆栈。
- 多租户隔离用例（跨 appId token、跨用户音色/分享）必须全通过。

### 4.3 缺陷分级

| 级别 | 定义 | 示例 |
| --- | --- | --- |
| S1 阻塞 | 核心链路不可用或数据错误 | 扣额度超扣、兑换不延长会员、token 可跨租户 |
| S2 严重 | 主要功能失败但有规避 | TTS 全 502、上传音色必失败、管理端 401 |
| S3 一般 | 边界/文案/分页问题 | 错误文案不一致、pageSize 未截断 |
| S4 轻微 | 体验/日志/文档 | 日志字段缺失、文档与实现不一致 |

### 4.4 自动化追溯

| 测试层 | 命令 | 覆盖 |
| --- | --- | --- |
| 单元 | `npx vitest run` | 业务规则、错误分支、加密、限流、映射 |
| E2E | `npm run test:e2e` | 登录、全端点冒烟、20 并发额度 |
| 手工 | 本文第 3 章 | 第三方真实调用、multipart、管理端、迁移、定时任务 |

> 新增接口时必须同步更新：第 1 章功能点、第 2 章接口索引、第 3 章用例，以及对应的 `*.spec.ts` / `*.e2e-spec.ts`。
