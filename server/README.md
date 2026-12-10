# 自建后端服务（server/）

saygoodlight 小程序的云端能力从微信云开发（TCB）迁移到自建服务器的实现。本目录是独立的 Node.js 包，可复用于其它小程序工具；不同应用通过 `X-App-Id` 做数据隔离。

> 设计与迁移背景见 `docs/superpowers/specs/2026-12-07-自有服务器后端迁移-design.md`，实施计划见 `docs/superpowers/plans/2026-12-08-自有服务器后端迁移.md`。

## 1. 架构

```
微信小程序
   │  HTTPS + Bearer token + X-App-Id
   ▼
Nginx / Caddy（TLS、反向代理）
   ▼
NestJS API（本目录）
   ├── MySQL 8.4   业务数据（12 张业务表）
   ├── Redis 7.4   登录会话、限流计数、配置缓存
   └── 外部服务     微信 jscode2session / Edge TTS / 硅基流动 / DeepSeek / 百度 ASR
```

- 服务端只承接原云函数负责的能力；LLM、ASR、TTS 等第三方调用仍可由客户端直连或经本服务代理。
- 所有业务表带 `app_id`，请求必须携带 `X-App-Id`；登录态与限流键也按 `appId` 隔离。
- 认证由服务端自行持有：`wx.login()` 的 code 经 `jscode2session` 换 openid，服务端签发 token 并存 Redis（默认 24 小时，单活登录）。
- 全局 `AuthGuard` 默认保护所有端点，仅显式 `@Public()` 的端点放行。

## 2. 技术栈与目录

- NestJS 12（ESM，相对导入带 `.js` 后缀）
- TypeORM + MySQL 8.4
- Redis 7.4 + ioredis
- Vitest、oxlint、Prettier
- Docker Compose（api / mysql / redis）

```
server/
├── src/
│   ├── common/                 基础部件
│   │   ├── config/             环境变量校验与 AppConfig
│   │   ├── database/           TypeORM 数据源与列转换器
│   │   ├── redis/              Redis 客户端与健康探针
│   │   ├── rate-limit/         原子计数限流
│   │   ├── crypto/             AES 加解密与随机 token
│   │   ├── wechat/             jscode2session
│   │   ├── guards/             AuthGuard / AdminGuard
│   │   ├── decorators/         @Public / @Admin / @CurrentUser / @AppId
│   │   ├── filters/            全局异常过滤器（统一错误信封）
│   │   ├── logger/             StructuredLogger
│   │   └── time/               业务日（Asia/Shanghai）
│   ├── modules/                业务模块
│   │   ├── auth/               登录与会话
│   │   ├── config/             系统配置读取
│   │   ├── users/              用户信息
│   │   ├── quota/              额度查询与原子扣减
│   │   ├── keys/               LLM / 百度 ASR 密钥下发
│   │   ├── tts/                Edge TTS 代理
│   │   ├── voices/             音色 CRUD、授权、分享解析
│   │   ├── redeem/             兑换码
│   │   ├── shares/             分享奖励
│   │   ├── logs/               客户端日志上传
│   │   ├── ops/                定时清理
│   │   ├── admin/              管理端接口
│   │   └── health/             健康检查
│   ├── database/               迁移、种子
│   └── scripts/                迁移 / 对账 / 发码 / 运维 CLI
├── test/integration/           集成测试（E2E）
├── docker-compose.yml
└── Dockerfile
```

## 3. 基础模块

| 模块 | 职责 |
| --- | --- |
| `common/config` | 环境变量 schema 校验；`AppConfig` 暴露 AES key、第三方密钥、管理端 token |
| `common/database` | `buildDataSourceOptions()` 惰性构建数据源（Nest 与 CLI 共用）；共享列转换器 |
| `common/redis` | ioredis 封装、连接错误日志、健康探针 |
| `common/rate-limit` | 窗口计数 + 可选锁定；键 `rl:{appId}:{scope}:{id}`，锁定键 `rl:lock:{appId}:{scope}:{id}` |
| `common/crypto` | `CryptoService`：AES-256-CBC 下发客户端密钥；AES-256-GCM 加密 `mini_apps.app_secret_enc`；`randomToken`、`safeEquals` |
| `common/wechat` | `jscode2session`，5 秒超时，微信错误码映射为业务错误 |
| `common/guards` | `AuthGuard` 校验 Bearer + `X-App-Id`；`AdminGuard` 校验 `X-Admin-Token` |
| `common/decorators` | `@Public()` 跳过登录校验；`@Admin()` 挂管理端守卫；`@CurrentUser()`、`@AppId()` 注入请求上下文 |
| `common/filters` | 统一异常响应，微信错误码 → HTTP 状态码 |
| `common/logger` | `StructuredLogger`，单对象字段 `where / what / context / result / error / traceId / appId` |
| `common/time` | `getBusinessDate()` / `getBusinessDayStart()`，固定 `Asia/Shanghai`，禁止用 UTC 日期切片 |

## 4. HTTP 接口

统一前缀 `/api/v1`。成功响应为扁平结构 `{ code: 0, ...业务字段 }`，不使用 `data` 包裹层；失败为 `{ code, error }`。

### 4.1 公开端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查，返回 `{status, db, redis, uptime}`；探针失败只降级为 `degraded`，HTTP 仍为 200 |
| POST | `/auth/login` | body `{code}`，返回 `openid / token / expires / expires_timestamp / isNewUser` |
| GET | `/config` | `?key=xxx` 单键或 `?keys=a,b` 多键；缺失键返回 `config: null` |
| POST | `/logs` | 客户端日志上传；Bearer 可选，token 无效按匿名接收 |

健康检查与管理端之外的公开端点均要求 `X-App-Id`。

### 4.2 需要登录（Bearer + X-App-Id）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/users/me` | 会员状态、当日配额、剩余额度 |
| POST | `/quota/consume` | 原子扣减额度；额度耗尽返回 403 `今日额度已用完` |
| POST | `/keys/llm` | body `{provider}`；AES-CBC 加密下发 LLM key |
| POST | `/keys/asr/baidu` | 加密下发百度 ASR 三元组，明文回传 appid |
| POST | `/tts/edge` | Edge TTS，返回裸 `audio/mpeg` 二进制；文本上限 160 字 |
| GET | `/voices` | 音色列表，返回 `{voices, current, limit}` |
| POST | `/voices` | multipart 上传：`file` + `name` + `text`，文件上限 10MB |
| DELETE | `/voices/:id` | 删除音色，返回 200 `{code:0}` |
| GET | `/voices/consent` | 是否已授权声纹 |
| POST | `/voices/consent` | 记录声纹授权（幂等） |
| GET | `/voices/shared/:voiceId` | `?fromOpenid=` 解析分享音色 |
| POST | `/redeem` | body `{code}`；兑换会员 |
| POST | `/shares/claim` | 分享奖励领取 |

### 4.3 管理端（X-Admin-Token）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/admin/stats` | 用户数、会员数、兑换码统计；必须带 `?appId=` |
| GET | `/admin/logs` | 客户端日志分页查询 |
| PUT | `/admin/config/:key` | 修改配置，body `{value}`，必须带 `?appId=` |
| POST | `/admin/redeem-codes` | 批量生成兑换码 |
| GET | `/admin/redeem-codes` | 按批次 / 状态查询兑换码 |

### 4.4 错误码与限流

| code | 含义 | HTTP |
| --- | --- | --- |
| `0` | 成功 | 200 |
| `-1` | 参数或业务校验错误 | 400 / 403 / 500 / 502 |
| `-2` | token 无效或过期 | 401 |
| `-3` | 资源不存在 | 404 |
| `-4` | 冲突（重复领取等） | 409 |
| `429` | 触发限流 | 429 |

429 响应体必须包含 `code: 429` 与 `retry_after`（秒）。

已启用的限流：

| scope | 维度 | 阈值 |
| --- | --- | --- |
| `auth/login` | IP | 20 次 / 60 秒 |
| `tts-edge` | openid / IP | 60 次 / 分；120 次 / 分 |
| `redeem` | IP / openid | 5 次 / 60 秒；3 次 / 60 秒，超限锁定 600 秒 |
| `logs/upload` | IP / openid | 300 次 / 60 秒；100 次 / 60 秒 |

## 5. 数据结构

数据库为 MySQL 8.4，字符集 `utf8mb4`，**不使用外键**，关联由应用层保证；时间列由数据库默认值维护。

### 5.1 租户与用户

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `mini_apps` | `app_id`、`name`、`app_secret_enc`、`enabled` | `app_id` 唯一；`app_secret_enc` 为 varbinary(512)（AES-256-GCM） |
| `users` | `app_id`、`openid`、`unionid`、`phone`、`membership_type`、`membership_expire_date`、`daily_quota`、`daily_quota_date`、`received_share_reward_at` | `(app_id, openid)` 唯一；`daily_quota` 是当日剩余额度的唯一权威来源 |

### 5.2 配置

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `system_config` | `app_id`、`config_key`、`config_value`、`updated_by` | `(app_id, config_key)` 唯一；`config_value` 为 TEXT |

种子包含 16 个键：默认/会员日配额、token 有效期、分享奖励、角色上限、日志级别、`system_prompt` 等。

### 5.3 额度与用量

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `daily_usage` | `app_id`、`user_id`、`usage_date`、`story_count`、`usage_details` | `(app_id, user_id, usage_date)` 唯一；只做统计与审计，不参与额度计算 |

### 5.4 兑换与会员

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `redeem_codes` | `code`、`instance_id`、`check_digit`、`batch_id`、`type`、`status`、`expired_at`、`redeemed_at`、`redeemed_user_id` | `code` 唯一；`type` 为 ENUM `MONTH / QUARTER / YEAR` |
| `membership_history` | `app_id`、`user_id`、`action`、`from_expire_date`、`to_expire_date`、`code`、`operator` | 会员变更审计 |
| `code_audit_logs` | `app_id`、`code_prefix`、`code_full`、`user_id`、`ip`、`user_agent`、`result`、`reason`、`expire_at` | 兑换行为审计，默认保留 365 天 |

### 5.5 音色

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `custom_voice_roles` | `id`、`app_id`、`user_id`、`name`、`custom_name`、`siliconflow_uri`、`preview_text`、`consent`、`shared_from_user_id` | `id` 为 **CHAR(32)** hex，跨分享链接传递 |
| `voice_consents` | `app_id`、`user_id`、`consent_type`、`granted_at`、`revoked_at` | `(app_id, user_id, consent_type)` 唯一 |
| `voice_audit_logs` | `app_id`、`user_id`、`action`、`voice_name`、`voice_uri`、`result` | 动作值为 `uploadVoice / deleteVoice` |

### 5.6 分享与日志

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `share_records` | `app_id`、`share_id`、`from_user_id`、`to_user_id`、`prompt`、`voice_uri`、`voice_id` | `(app_id, share_id)` 唯一，用于防重放 |
| `client_logs` | `app_id`、`openid`、`level`、`module`、`action`、`context`、`error`、`client_info`、`expire_at` | 默认保留 30 天；`level` 为 ENUM |

### 5.7 关键规则

- 会员判定：`membership_type = 1` 且 `membership_expire_date > now`；对外返回的 `membership_type` 是**派生值**，过期会员返回 `0` 且 `expire_date` 为 `null`，数据库值等清理任务降级。
- 额度扣减必须使用单条原子 SQL，并同时处理跨天重置；禁止“先查再改”。
- 业务日统一按 `Asia/Shanghai`，禁止 `toISOString().slice(0,10)`。
- 兑换成功只更新会员类型与到期日，不改当日额度；到期日按 `max(现有到期日, now) + 类型天数` 计算。
- 分享奖励以 `(app_id, share_id)` 唯一索引防重放；接收方奖励用条件 UPDATE 判定，确保只发一次。

> **会员体系二期：统一会员（未实现）** —— 当前 `users.membership_*` 按 `app_id` 隔离，
> 每个小程序独立一份会员；二期目标是一个会员通行工具箱内所有小程序，需要跨应用身份映射
>（优先 `unionid`）、统一会员服务/权益中心、各工具权益映射与灰度迁移。本期明确不做，
> 仅保留 `TODO(会员二期)` 注释与语义预埋，表结构/接口不变。详见
> `packages/saygoodlight/docs/self-hosted-backend.md` §10 与
> `docs/superpowers/specs/2026-12-08-自有服务器后端迁移-实现偏差.md`「二期未实现项」。

## 6. 本地运行

```bash
cd server

# 1. 配置环境变量（不要直接 cp，按需就地编辑）
cp .env.example .env   # 首次可复制，随后按环境修改

# 2. 启动依赖
docker compose up -d mysql redis

# 3. 建表与种子
npm run migration:run
npm run seed

# 4. 启动服务
npm run start:dev
```

本机 3000 端口被其它进程占用时，可用 `PORT=3011 npm run start:prod` 冒烟。

## 7. 脚本

| 命令 | 说明 |
| --- | --- |
| `npm run migration:run` | 执行数据库迁移（会先构建） |
| `npm run migration:revert` | 回滚最近一次迁移 |
| `npm run migration:show` | 查看迁移状态 |
| `npm run seed` | 非破坏性写入配置与应用种子（已存在的键跳过） |
| `npm run codes:generate -- --type MONTH --count 100 --days 30` | 生成兑换码（需先 `npm run build`） |
| `npm run migrate:tcb` | 从 TCB 迁移存量数据（需 `@cloudbase/node-sdk` 与 TCB 凭据） |
| `npm run reconcile` | 迁移后对账，差值非 0 时退出码为 1 |
| `npm test` | 单元测试（Vitest） |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run lint` | oxlint 静态检查 |

## 8. 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | 是 | MySQL 连接；本机默认端口 `13306` |
| `DB_ROOT_PASSWORD` | 是 | 仅 compose 初始化 MySQL 用，应用不使用 |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | 是 | MySQL 8 `caching_sha2_password` 需要；启用 TLS 后应设 `false` |
| `REDIS_URL` | 是 | 本机默认 `redis://127.0.0.1:16379` |
| `APP_SECRET_MASTER_KEY` | 是 | 32 字节 hex，加密 `mini_apps.app_secret_enc` |
| `AES_SHARED_KEY` | 是 | 32 字节 hex，必须与客户端内置 key 一致，缺失即启动失败 |
| `ADMIN_TOKEN` | 是 | 管理端 `X-Admin-Token`，至少 16 位 |
| `DEEPSEEK_API_KEY` / `SILICON_FLOW_API_KEY` | 是 | 下发给客户端的 LLM 密钥 |
| `BAIDU_ASR_APPID` / `BAIDU_ASR_API_KEY` / `BAIDU_ASR_SECRET_KEY` | 是 | 下发给客户端的百度 ASR 凭据 |
| `WECHAT_APP_SECRET` | 是 | 仅种子脚本加密写入 `mini_apps`，不下发客户端、不写日志 |
| `TCB_ENV_ID` / `TCB_SECRET_ID` / `TCB_SECRET_KEY` | 迁移时 | TCB 存量迁移脚本使用 |
| `LOG_LEVEL` | 否 | 日志级别，默认 `info` |

## 9. 部署

`docker-compose.yml` 定义三个服务：

- `api`：本服务，容器内监听 3000，宿主映射 `127.0.0.1:${API_PORT:-3000}`
  （宿主 3000 被占用时在 `.env` 里设 `API_PORT`，容器内端口不变，healthcheck 与反代上游不受影响）
- `mysql`：MySQL 8.4，宿主映射 `127.0.0.1:13306`
- `redis`：Redis 7.4，宿主映射 `127.0.0.1:16379`

生产环境在前面加 Nginx / Caddy 做 TLS 与反向代理；反向代理后必须在应用中启用 `trust proxy`，否则限流会把所有请求识别为同一个 IP。

完整的运维部署手册（首次部署、发布回滚、备份恢复、反代配置、故障排查）见 **`server/docs/deployment.md`**；
备份脚本为 `server/scripts/backup-db.sh`。
仓库根目录还提供一键部署脚本 `scripts/deploy.sh`（环境检查 → 生成配置 → 构建 → 迁移 → 种子 → 验收），幂等可重跑。

日常发布已接入 GitHub Actions：合并到 `main` 后自动跑 CI（`.github/workflows/ci.yml`），
再通过 `.github/workflows/deploy.yml` 调用 `scripts/cd-release.sh` 完成「备份 → 构建 → 迁移 → 重启 → 验收 → 失败回滚」。
配置方式见部署手册 §4。

## 10. 相关文档

- 服务端接口测试用例：`server/docs/interface-test-cases.md`
- **运维部署手册：`server/docs/deployment.md`**
- 设计文档：`docs/superpowers/specs/2026-12-07-自有服务器后端迁移-design.md`
- 实施计划：`docs/superpowers/plans/2026-12-08-自有服务器后端迁移.md`
- 项目总览：`PROJECT_GUIDE.md`
