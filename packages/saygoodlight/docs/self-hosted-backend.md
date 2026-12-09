# saygoodlight 自有服务器后端：部署与运维手册

本文件对应迁移设计 `docs/superpowers/specs/2026-12-07-自有服务器后端迁移-design.md`（下称 spec），
是**上线部署、日常运维、故障排查**的唯一入口。实现与 spec 的差异见
`docs/superpowers/specs/2026-12-08-自有服务器后端迁移-实现偏差.md`。

> 状态：P1/P2 阶段。`packages/saygoodlight/cloudfunctions/` 与 TCB 集合**仍然保留可用**，
> 按 spec §4.13 的 P3 出口条件（老版本调用量连续 7 天为 0）才允许删除。

---

## 1. 拓扑与端口

```
小程序 ──HTTPS──> Caddy/Nginx（宿主机，443）
                     │ 127.0.0.1:${API_PORT:-3000}
                     ▼
                docker compose（三个容器）
                  ├── api     NestJS，容器内 3000
                  ├── mysql   MySQL 8.4，容器内 3306（宿主回环 13306）
                  └── redis   Redis 7.4，容器内 6379（宿主回环 16379）
```

- 反代**不进 compose**，始终是"三个容器"。
- api 只绑宿主回环 `127.0.0.1`，公网流量必须经反代；不要在 compose 里把它暴露到 `0.0.0.0`。
- 健康检查：`GET /api/v1/health`，返回 DB / Redis 连接状态；容器内 healthcheck 也打这个地址。
- 三容器全部 healthy 才是"服务可用"，单看 api 起来不算。

### 1.1 常用命令

> **运维执行版**（首次部署、发布升级、回滚、备份恢复、反代、故障排查的完整命令）见
> `server/docs/deployment.md`，按顺序复制即可。本节只保留日常最高频的几条。

```bash
cd server

# 起数据库依赖（首次或重建时）
docker compose up -d mysql redis --wait

# 起 / 重建 api（改了 server 代码必须加 --build；只改端口/环境变量可省）
docker compose up -d --build api

# 三容器状态（含 healthcheck）
docker compose ps

# 应用日志（结构化 JSON，stdout）
docker compose logs -f --tail=200 api

# 数据库 schema 与种子（幂等，可重复执行；无需宿主机装 Node）
docker compose run --rm --no-deps api node dist/scripts/migration.js run
docker compose run --rm --no-deps api node dist/scripts/seed.js

# 健康检查
curl -fsS "http://127.0.0.1:${API_PORT:-3000}/api/v1/health"
```

**宿主 3000 被占用时**：只改 `.env` 里的 `API_PORT=3011`，然后 `docker compose up -d api`。
容器内端口恒为 3000，`PORT` 与环境无关；反代上游改成 `127.0.0.1:3011` 即可，healthcheck 不用动。

> **必须加 `--build` 的场景**：`docker compose up` 默认复用已有镜像，不会因为
> `server/src` 变化自动重建。改过服务端代码后必须 `docker compose up -d --build api`，
> 否则容器仍在跑旧镜像（典型表现：新端点返回 404，而本地 `npm run test:e2e` 正常）。

---

## 2. 环境变量全量清单

所有变量只从环境读取，**禁止硬编码兜底**。除标注"工具链专用"的变量外，全部由
`server/src/common/config/env.schema.ts` 的 zod schema 校验：**缺失或非法 → 启动失败（fail fast）**，
错误信息形如 `环境变量校验失败（缺失或非法时禁止启动）: DB_HOST: ...`，进程以非零码退出。

| 变量 | 必填 | 默认 / 取值 | 作用 | 缺失或非法时的行为 |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | 否 | `development`；`production`/`development`/`test` | 运行环境 | 非法值 → 启动失败 |
| `PORT` | 否 | `3000` | 容器内监听端口 | 非正整数 → 启动失败；**不要**用它改宿主端口 |
| `LOG_LEVEL` | 否 | `info`；`error`/`warn`/`info`/`debug`/`trace` | 结构化日志级别 | 非法值 → 启动失败 |
| `TZ` | 否 | 建议 `Asia/Shanghai` | 仅影响进程本地时区与日志时间戳 | 不参与 zod 校验。业务日（配额重置/兑换码过期/日志归档）由 `common/time/business-day.ts` **硬编码** `Asia/Shanghai` 计算，不随 `TZ` 漂移 |
| `API_PORT` | 否 | `3000` | **仅 docker compose 用**：宿主侧端口映射 | 不参与 zod 校验。宿主该端口被占 → api 容器起不来（`port is already allocated`），改值重建即可 |
| `TRUST_PROXY` | 否 | `false`；`true`/`false` | 是否信任一层反向代理 | 非法值 → 启动失败。**仅部署在 Nginx/Caddy 之后设 true；直连公网必须 false**，否则 `X-Forwarded-For` 可伪造、IP 限流失效 |
| `DB_HOST` | 是 | — | MySQL 主机 | 缺失 → 启动失败 |
| `DB_PORT` | 否 | `3306` | MySQL 端口 | 非正整数 → 启动失败 |
| `DB_USER` | 是 | — | 应用数据库账号 | 缺失 → 启动失败 |
| `DB_PASSWORD` | 是 | — | 应用数据库口令 | 缺失 → 启动失败 |
| `DB_NAME` | 是 | — | 数据库名 | 缺失 → 启动失败 |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | 否 | `true`；`true`/`false` | 允许 mysql2 在无 TLS 时取服务端 RSA 公钥（MySQL 8 `caching_sha2_password` 必需） | 非法值 → 启动失败。启用 TLS 后应改 `false` |
| `DB_ROOT_PASSWORD` | 是（compose） | — | **仅 compose 初始化 MySQL 用**（root 口令 / healthcheck），应用不读 | 缺失 → `docker compose` 直接拒绝启动 mysql；不影响 api 的 zod 校验 |
| `REDIS_URL` | 是 | — | Redis 连接串，如 `redis://:pass@redis:6379` | 缺失 → 启动失败；连不上 → 启动期健康检查失败、鉴权/限流不可用 |
| `APP_SECRET_MASTER_KEY` | 是 | 32 字节 hex（64 个 hex 字符） | AES-256-GCM 加密 `mini_apps.app_secret_enc` | 缺失或非 64 hex → 启动失败 |
| `AES_SHARED_KEY` | 是 | 32 字节 hex（64 个 hex 字符） | `/keys/llm`、`/keys/asr/baidu` 的 AES-256-CBC 下发密钥 | 缺失或非 64 hex → **启动失败，绝不兜底**（spec §8 第 19 条） |
| `ADMIN_TOKEN` | 是 | ≥16 位 | 管理端 `X-Admin-Token` | 缺失或过短 → 启动失败 |
| `DEEPSEEK_API_KEY` | 是 | — | 下发给客户端 | 缺失 → 启动失败 |
| `SILICON_FLOW_API_KEY` | 是 | — | 下发给客户端 + 语音克隆调用 | 缺失 → 启动失败 |
| `BAIDU_ASR_APPID` | 是 | — | 下发给客户端 | 缺失 → 启动失败 |
| `BAIDU_ASR_API_KEY` | 是 | — | 下发给客户端 | 缺失 → 启动失败 |
| `BAIDU_ASR_SECRET_KEY` | 是 | — | 下发给客户端 | 缺失 → 启动失败 |
| `WECHAT_API_BASE` | 否 | `https://api.weixin.qq.com` | jscode2session 基址（测试打桩用） | 非合法 URL → 启动失败 |
| `WECHAT_APP_SECRET` | 是 | — | saygoodlight 小程序 appSecret，仅供种子脚本加密写入 `mini_apps`；不写日志、不下发 | 空值或缺失 → 启动失败 |
| `TCB_ENV_ID` | 仅迁移 CLI | — | TCB 环境 ID | 只在 `npm run migrate:tcb` / `npm run reconcile` 需要；缺失 → 迁移脚本报错退出，**不影响 API 启动** |
| `TCB_SECRET_ID` | 仅迁移 CLI | — | TCB 密钥 ID | 同上 |
| `TCB_SECRET_KEY` | 仅迁移 CLI | — | TCB 密钥 Key | 同上 |
| `MIGRATE_APP_ID` | 否 | `wx7101ac8682147df6` | 迁移目标 appid（appid 不得变更，见 spec §4.1） | 缺省用默认值；显式配错 → 数据写进错误 appid，需人工修数 |

补充说明：

- `SENSITIVE_KEYS`（`env.schema.ts`）覆盖 DB 口令、三类密钥、`ADMIN_TOKEN`、第三方 key、
  `WECHAT_APP_SECRET`；结构化日志统一走 `maskValue` 脱敏，**不要把 .env 原样打印**。
- 变更任何变量后必须 `docker compose up -d api` 重建容器，`restart` 不会重读 `.env`。
- 生产环境变量注入是 spec §4.9 第 6 步，属上线阻塞项。

---

## 3. AES_SHARED_KEY 与安全边界（必须理解）

- `AES_SHARED_KEY` 必须与客户端 `packages/saygoodlight/utils/crypto.js` 内置的
  `DEFAULT_KEY_HEX` **完全一致**（当前值 `8f8fe237…0ce7`）。服务端用它做 AES-256-CBC 加密，
  客户端用同一把 key 解密。两边任何一侧改 key，密钥下发立即失效（表现为客户端拿不到明文 key、
  LLM/ASR 全部失败）。
- 客户端 `utils/crypto.ts` / `crypto.js` 的**解密逻辑保持不变**，不是本次迁移的改造点。
- **这层加密不构成真正的密钥保护**：小程序包可被逆向，内置 key 可被提取，抓包/调试也只是增加一点门槛。
  真正的信任边界是 **HTTPS + token 鉴权 + 只发给已登录用户**。不要把它当作"密钥安全"卖点，
  也不要在日志、错误信息、监控里回显明文 key。
- 密钥轮换：`AES_SHARED_KEY` 是客户端硬编码的，换 key 必须发新版本小程序，属于高风险操作；
  轮换前先用 spec §8 第 18 条的"服务端加密 → 客户端解密"往返自测。

---

## 4. 域名与 ICP 备案（上线前置清单，spec §4.9）

按顺序执行，**第 1–3 步是最长路径（约 1–3 周），必须最先启动**：

1. **域名注册**：建议 `api.<主域>`，与小程序主体一致。
2. **ICP 备案**：主体须与小程序主体一致；备案期间无法作为微信合法域名。
3. **备案生效满 24 小时**：微信控制台才允许配合法域名。
4. **微信控制台配置合法域名**：`request` + `uploadFile` 两类都要配；
   只填纯域名（`https://api.example.com`，443 端口、无路径）。
5. **宿主机 Caddy/Nginx 反代 + TLS**：自动续期；上游指向 `127.0.0.1:${API_PORT:-3000}`；
   **反代之后 `TRUST_PROXY=true`**，直连公网保持 `false`。
6. **生产环境变量注入**：DB 口令、`APP_SECRET_MASTER_KEY`、`AES_SHARED_KEY`、第三方 key、
   `ADMIN_TOKEN`、`WECHAT_APP_SECRET` 等，全部走环境变量，禁止写进镜像或仓库。

备案未完成期间：只能用微信开发者工具勾选"不校验合法域名"联调，**不能发正式版**。

---

## 5. 上线阶段与回滚（spec §4.13）

| 阶段 | 内容 | 出口条件 |
| --- | --- | --- |
| P0 基础设施 | 服务器、MySQL、Redis、迁移脚本、域名备案启动 | 数据对账通过 |
| P1 双轨 | 服务端上线；**云函数保持可用**，老版本小程序照常工作 | 新接口冒烟 + 压测通过 |
| P2 切流 | 发新版本，客户端走 HTTP；云函数仍在线 | 灰度 100%，错误率稳定 ≥7 天 |
| P3 下线 | 老版本调用量归零后，删除 `packages/saygoodlight/cloudfunctions`、移除 `cloudbaserc.json` 函数注册、清理对应 TCB 集合 | 老版本调用量连续 7 天为 0 |

**回滚手段：**

- **P1/P2 可回滚**：云函数与自有服务器并存，回退小程序版本即可恢复旧链路；
  服务端出问题不影响老版本。
- **P3 之后不可回滚**：云函数与 TCB 集合已删除，新数据只存在 MySQL。
  真要回退只能"重新部署云函数 + 从 MySQL 反向导出"，成本极高。
- P2 期间新版本写 MySQL、老版本读 TCB，**两边数据不互通**；上线前必须完成老版本流量观测，
  必要时保留双写开关。执行 P3 前务必确认调用量归零，而不是"看起来没人用"。

---

## 6. 客户端 `.ts` → `.js` 转译铁律

小程序运行的是 `.js`，仓库里同时存在 `.ts` 源码与历史手写 `.js` 产物。转译脚本：

```bash
cd packages/saygoodlight

# 只补「没有同名 .js」的 .ts（安全，不动历史产物）
node scripts/transpile-runtime.js

# 明确要覆盖某些文件的 .js（必须显式列出，绝不批量覆盖）
node scripts/transpile-runtime.js services/http-client.ts runtime/bootstrap.ts
```

规则：

- **无参运行只补缺失，不覆盖**已有 `.js`；改完 `.ts` 后必须**显式传参**重新生成对应 `.js`，
  否则小程序跑的还是旧逻辑。
- 转译只做语法转换，**不做类型检查**；类型问题用 `cd server && npx tsc --noEmit` 或客户端独立检查。
- 提交前确认 `.ts` 与 `.js` 内容同步；只改一边是线上事故的常见来源。

---

## 7. 故障排查

### 7.1 登录失败 40029 / 45011

| 现象 | 根因 | 处理 |
| --- | --- | --- |
| `POST /auth/login` 返回 400，`errcode=40029`（invalid code） | code 已用过/过期/不属于该 appid；或 `X-App-Id` 与 appid 不匹配 | 客户端确认先 `wx.login()` 拿新 code 再请求，且 `X-App-Id` 与小程序 appid 一致；服务端确认 `mini_apps` 里该 appid 的 appSecret 正确 |
| `45011`（frequency limit） | 同一用户/同一 IP 登录过于频繁 | 客户端退避重试；服务端检查 `auth/login` IP 限流（20 次/分）。若反代后**所有人共享同一个 IP**，见 7.5 |
| 401 `code:-2` | token 失效（单活 token，新登录覆盖旧 token） | 客户端触发一次重新登录并重放；属于正常语义，不是故障 |
| `40013 invalid appid` | `X-App-Id` 配错或未带 | 检查客户端 `runtime/config.ts` 的 appid 与请求头 |

### 7.2 额度异常（remaining_quota 不变 / 扣成负数 / 每天都重置）

- 先查 `daily_usage` 与 `users.daily_quota`：额度扣减走 SQL 原子更新，`remaining_quota`
  必须体现"已用"；`daily_quota` 是唯一权威上限。
- 跨天不重置：检查业务日口径（`common/time/business-day.ts`，固定 `Asia/Shanghai`），
  不要依赖容器 `TZ`；DB 会话时区应为 UTC。
- 并发下扣成负数：确认接口走的是原子更新而不是"先读后写"；
  spec §8 第 6 条要求 20 并发不超扣。
- 兑换码兑换后额度被重置：属于回归缺陷。R107 约定**兑换只改会员类型与到期日，不碰 `daily_quota`**。

### 7.3 TTS 429

- 阈值：`tts/edge` 按 openid 60 次/分、IP 120 次/分。
- 响应体带 `code:429` 与 `retry_after`（秒），同时带 `Retry-After` 头；客户端
  `handleRateLimit` 据此提示"N 秒后再试"。
- 如果**所有用户同时 429**：极可能是 `TRUST_PROXY` 配错导致 `req.ip` 全是反代 IP，
  所有人共享同一个 IP 桶 —— 按 7.5 处理。
- 文本超过 160 字返回 400，不是 429；先看 body 里的 `error` 区分。

### 7.4 音色上传失败

| 现象 | 排查点 |
| --- | --- |
| 400 参数错 | multipart 必须带 `file`（音频）+ `name` + `text`；`file` 字段名不能改 |
| 413 / 上传被拒 | 单文件上限 10MB（微信 `wx.uploadFile` 上限）；反代 `client_max_body_size` 也要 ≥10MB |
| 上传成功但硅基流动建角色失败（502） | 检查 `SILICON_FLOW_API_KEY`、硅基流动余额与角色上限；服务端日志含上游错误码 |
| 角色数超限 | `system_config.custom_role_limit`，超限返回明确提示，不是 500 |
| 删除音色报失败 | 删除契约为 `200 {code:0}`，客户端 `deleteCustomVoice` 应返回 `success:true`；若报错先核对服务端版本 |
| 分享链接 `vid=` 打不开 | `custom_voice_roles.id` 必须是 32 位 hex；老数据迁移后核对一遍 |

### 7.5 反代 IP 与 `TRUST_PROXY`

现象：日志里 `req.ip` 全是 `127.0.0.1` 或同一个反代地址；IP 限流"误伤全体"；
审计日志无法定位来源。

- 反代之后：`.env` 设 `TRUST_PROXY=true`，重启 api。Express 只信任**一层**代理，
  取 `X-Forwarded-For` 首跳作为客户端 IP。
- 直连公网（无可靠反代）：必须 `TRUST_PROXY=false`。否则任何客户端都能伪造
  `X-Forwarded-For` 绕过 IP 限流，属于安全缺陷。
- 多层代理（CDN + Nginx）不在本期支持范围：信任层数写死为 1，多一层会拿到 CDN 回源 IP。

### 7.6 其他

- **api 起不来、日志是 `环境变量校验失败`**：按报错里的变量名补齐 `.env`，不要临时改代码兜底。
- **api healthy 但接口 500**：`docker compose logs api` 看结构化日志的 `where/what/context`；
  DB/Redis 连接失败会在启动阶段就暴露。
- **迁移/种子报错**：先 `docker compose ps` 确认 mysql healthy，再跑 `npm run migration:run`；
  迁移脚本幂等，可重复执行。
- **体积守卫报警**：`node scripts/check-package-size.js`；`server/` 已在
  `project.config.json` 的 `packOptions.ignore` 中，不会进入小程序包。

---

## 8. spec §8 十九条验收标准：验证方式与状态

状态含义：
- **本地已验证**：本仓库可自动化或已实际执行通过。
- **待真机验证**：需要真机/真实小程序环境，本地无法替代。
- **待备案后验证**：依赖域名备案、合法域名与生产部署。

| # | 验收标准 | 验证方式 | 状态 |
| --- | --- | --- | --- |
| 1 | `docker compose up` 一键起三容器，`/api/v1/health` 返回 DB/Redis 正常 | `docker compose ps` 三容器 healthy + `curl /api/v1/health` | 本地已验证 |
| 2 | 真机 `wx.login` 换到的 openid 与 TCB `WXContext.OPENID` 逐条一致（抽样 ≥20 用户） | 真机登录日志与 TCB 调用日志逐条比对，抽样 ≥20 | **待真机验证（上线阻塞项，未验证）** |
| 3 | 迁移脚本幂等：连跑两次对账一致 | `npm run migrate:tcb` ×2 + `npm run reconcile` | 待迁移环境验证（脚本逻辑本地已验证） |
| 4 | 迁移后付费用户显示正确会员到期日与剩余额度 | 迁移后**真实数据**抽样核对小程序页面 | 待备案后验证（需迁移后数据） |
| 5 | 兑换码端到端可用，错误分支提示明确 | 服务端单测 + 客户端用例；真机走一遍 | 本地已验证（真机复验待做） |
| 6 | 20 并发额度不超扣 | E2E「20 并发额度不超扣」用例 | 本地已验证 |
| 7 | Edge TTS 返回可播放 mp3，160 字上限与限流生效 | 服务端单测/E2E + 真机播放 | 本地已验证（真机播放待验） |
| 8 | 音色上传直传自有服务器并在硅基流动建角色；删除与上限生效 | E2E 音色上传/删除用例；真机上传一次 | 本地已验证（真实上游待真机） |
| 9 | 分享领取幂等：同一 `shareId` 只发一次奖励 | 服务端单测 + E2E | 本地已验证 |
| 10 | 客户端日志上传到 `client_logs` 并可在管理端查询 | E2E + `GET /admin/logs` | 本地已验证 |
| 11 | 两个守卫通过，且包体积不因 `server/` 增加 | `node scripts/check-architecture.js`、`node scripts/check-package-size.js` | 本地已验证 |
| 12 | 服务端单测覆盖 token 生命周期/原子扣减/兑换码/限流/配置/微信错误码 | `npx vitest run`（≥269 用例） | 本地已验证 |
| 13 | 音色 id 契约为 32 位 hex；分享 `vid=` 可解析并取到 `voiceUri` | 迁移后数据抽查 + E2E 分享回环 | 待迁移后数据验证（契约本地已验证） |
| 14 | `GET /config` 双形态（单键值 / 多键对象） | 服务端单测 + 客户端两处读法用例 | 本地已验证 |
| 15 | 删除音色返回 `200 {code:0}`，客户端 `success:true` | 服务端单测 + 客户端用例 | 本地已验证 |
| 16 | 限流 429 body 含 `retry_after`，客户端能提示等待秒数 | 服务端单测 + 客户端 `handleRateLimit` 用例 | 本地已验证 |
| 17 | 兑换成功后设置页与首页显示正确会员到期日（无 `expireTime` undefined） | 真机兑换一次并查看两处页面 | 待真机验证（需迁移后数据） |
| 18 | AES 加解密往返一致（服务端加密 → 客户端解密 → 明文逐字节相同） | 用同一 `AES_SHARED_KEY` 做往返自测 | 本地已验证（客户端侧真机复验待做） |
| 19 | 未配置 `AES_SHARED_KEY` 时启动失败，不再静默兜底 | 去掉该变量启动一次，观察非零退出 | 本地已验证 |

> **上线阻塞项**：第 2 条目前**未验证**。必须在域名备案完成、灰度发版前，
> 在真机环境抽样 ≥20 个用户逐条比对 openid 后才能解除阻塞。
> 第 4/13/17 条依赖迁移后的真实数据，同样不能以本地测试替代。

---

## 9. 仓库守卫（防止回潮）

- `packages/*/runtime/self-hosted.js` 存在即表示该分包已自持后端；
  `scripts/check-architecture.js` 会扫描该分包内所有 `.js`/`.ts`（跳过 `node_modules`/`test`/
  `cloudfunctions`/`dist`），出现字面量 `wx.cloud.` 直接报错：
  「该分包已自持后端，不得再调用 wx.cloud SDK」。
- `server/` 已加入根 `project.config.json` 的 `packOptions.ignore`，
  `node scripts/check-package-size.js` 不会把它算进小程序体积。
- 两个守卫都应进 CI / 提交前检查；报错说明有文件漏改，不要绕过。

---

## 10. 会员体系二期：统一会员（未实现）

> 本节只做**语义标注**，本期不实现、不改表结构、不改接口、不新增迁移。
> 实现偏差记录见 `docs/superpowers/specs/2026-12-08-自有服务器后端迁移-实现偏差.md`「二期未实现项」。

### 10.1 当前状态（一期）

- 会员数据按 `app_id` 隔离：`users` 表以 `(app_id, openid)` 唯一，
  `membership_type` / `membership_expire_date` 是**每个小程序各自一份**。
- `GET /users/me`、`POST /quota/consume` 的会员判定都只读当前 `X-App-Id` 对应的用户行；
  A 小程序的会员在 B 小程序里仍是免费用户。
- `X-App-Id` 多租户隔离是安全边界，**二期也不取消**；统一会员是"跨应用共享权益"，
  不等于"跨应用共享数据"。

### 10.2 二期目标

一个会员身份可通行工具箱内**所有小程序**：用户在任一工具购买/兑换会员后，
其余工具自动获得对应权益（是否全量互通、还是按工具映射，由权益中心配置）。

需要的能力（均未实现）：

1. **跨应用身份映射**：以微信 `unionid` 为主键把同一自然人在不同 appid 下的
   `users` 记录关联起来（`unionid` 当前已预留列，未参与判定）；无 `unionid` 时需明确降级策略。
2. **统一会员服务 / 权益中心**：会员状态从"每个 app 一行"上升为"一个身份一份权益"，
   需要统一的到期时间、权益类型、发放/撤销与审计口径。
3. **各工具权益映射**：不同工具对"会员"的定义不同（配额、角色上限、功能开关），
   需要一层"统一权益 → 工具权益"的映射与配置。
4. **灰度迁移**：存量各 app 独立会员数据如何合并/去重、冲突时以谁为准、
   迁移期间新旧判定如何并存与回滚。

### 10.3 本期边界

- 明确**不做**：不改 `users` 表结构、不新增统一会员表、不改任何接口契约与判定逻辑、
  不写迁移脚本。
- 仅在代码中保留 `TODO(会员二期)` 注释（entity / users.service / quota.service），
  提醒后来者判定点在哪里。
- 现有"按 `app_id` 隔离 + 每个小程序独立会员"的行为是一期的**正确行为**，不是缺陷。
