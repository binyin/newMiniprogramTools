# 部署运维手册（server/）

本手册面向运维，按顺序复制命令即可完成部署、升级、回滚、备份与排障。
开发侧设计说明见 `server/README.md`；本文只讲"在服务器上怎么跑"。

> 约定：以下命令全部在**服务器上的 `server/` 目录**内执行（例：`/opt/mytool/server`），
> 使用 Docker Compose v2（`docker compose` 子命令，不是老的 `docker-compose`）。
> 运维不需要安装 Node.js / npm，只有构建镜像时才用到 Docker。

---

## 1. 架构与端口

```
公网 443
  │
Nginx / Caddy（TLS、反向代理）
  │  127.0.0.1:${API_PORT}
  ▼
api 容器（NestJS，容器内固定 3000）
  ├── mysql 容器   127.0.0.1:13306 → 3306
  └── redis 容器   127.0.0.1:16379 → 6379
```

| 服务 | 容器内端口 | 宿主映射 | 是否可对外 |
| --- | --- | --- | --- |
| `api` | 3000 | `127.0.0.1:${API_PORT:-3000}` | 仅经反向代理对外 |
| `mysql` | 3306 | `127.0.0.1:${MYSQL_HOST_PORT:-13306}` | 否，只绑回环 |
| `redis` | 6379 | `127.0.0.1:${REDIS_HOST_PORT:-16379}` | 否，只绑回环 |

- 三个服务都配置了 `restart: unless-stopped` 与 healthcheck，宿主机重启后自动拉起（前提 Docker 服务已 `systemctl enable docker`）。
- 数据落在命名卷 `mytool-server_mysql-data`、`mytool-server_redis-data`，删容器不丢数据。

---

## 2. 前置条件

| 项 | 要求 | 自查命令 |
| --- | --- | --- |
| 操作系统 | Linux x86_64，2 核 4G 起步，磁盘 ≥ 20G | `uname -m; free -h; df -h` |
| Docker | ≥ 24，daemon 已启用 | `docker version` |
| Compose | v2.17 以上（需要 `--wait`） | `docker compose version` |
| 目录 | 代码放在固定路径，例 `/opt/mytool` | `ls /opt/mytool/server` |
| 出网 | 构建时访问 npm 源；运行时访问微信、硅基流动、DeepSeek、Edge TTS | `curl -I https://registry.npmjs.org` |

端口占用自查（有输出说明被占，需改 `.env` 的 `API_PORT`）：

```bash
ss -lntp | grep -E ':(3000|13306|16379)\b' || echo "端口空闲"
```

---

## 3. 首次部署

### 3.0 一键部署（推荐）

仓库根目录的 `scripts/deploy.sh` 把 §3.1–§3.7 的全流程串起来，幂等、可重复执行：

```bash
cd /path/to/mytool
SKIP_SYSTEM_INIT=1 SKIP_DOCKER_INSTALL=1 \
DEEPSEEK_API_KEY=... SILICON_FLOW_API_KEY=... \
BAIDU_ASR_APPID=... BAIDU_ASR_API_KEY=... BAIDU_ASR_SECRET_KEY=... \
WECHAT_APP_SECRET=... \
API_PORT=3011 bash scripts/deploy.sh
```

执行顺序：环境检查 →（可选）系统初始化 →（可选）装 Docker → 合并/生成 `server/.env`
→ 配置自检 → 端口检查 → 构建镜像 → 起 MySQL/Redis → 迁移 → 种子 → 起 api → 接口验收 → 部署摘要。

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `API_PORT` / `MYSQL_HOST_PORT` / `REDIS_HOST_PORT` | 3000 / 13306 / 16379 | 宿主端口，只绑回环 |
| `STACK_NAME` | `mytool-server` | compose 项目名，卷名前缀随它变 |
| `NPM_REGISTRY` | `https://registry.npmmirror.com` | 构建期 npm 源 |
| `TRUST_PROXY` | 沿用 `.env` | 挂反代后传 `1` |
| `DB_PASSWORD` / `DB_ROOT_PASSWORD` / `APP_SECRET_MASTER_KEY` / `ADMIN_TOKEN` | 复用或自动生成 | 数据卷已存在时强制复用，避免 Access denied |
| `AES_SHARED_KEY` | 取 `.env` / `.env.example` | **绝不随机生成**，必须与小程序内置 key 一致 |
| 第三方 key、`WECHAT_APP_SECRET` | 读 `.env` | 缺失即失败；仅内网联调可用 `ALLOW_PLACEHOLDER_KEYS=1` 写占位值 |
| `SKIP_SYSTEM_INIT` / `SKIP_DOCKER_INSTALL` / `SKIP_BUILD` / `SKIP_MIGRATION` / `SKIP_SEED` / `SKIP_VERIFY` | `0` | 置 `1` 跳过对应步骤 |
| `FORCE` | `0` | 置 `1` 才允许强杀端口占用进程（默认只报错） |

产物：`server/.env`（600，每次部署前备份为 `.env.bak.<时间戳>`）、
`<仓库根>/.secrets.env`（600，自动生成/复用的密钥，**必须离线备份**，已加入 `.gitignore`）。

脚本在以下情况会主动中止而不是硬闯：已有数据卷但 `.env` 丢失（密码未知）、
`AES_SHARED_KEY` 格式非法、第三方 key 缺失、端口被非本项目进程占用（`FORCE` 未开）。

下面 §3.1–§3.7 是手工分步版，便于排障或定制；两者等价。

### 3.1 准备目录与配置文件

```bash
cd /opt/mytool/server
cp .env.example .env
```

### 3.2 生成密钥并填写 `.env`

密钥一律现场生成，不要用示例值：

```bash
openssl rand -hex 32   # APP_SECRET_MASTER_KEY
openssl rand -hex 32   # DB_PASSWORD
openssl rand -hex 32   # DB_ROOT_PASSWORD
openssl rand -hex 24   # ADMIN_TOKEN（≥16 位即可，24 位足够）
```

`.env` 必填项（缺任一项服务直接启动失败，日志会写明哪个变量不合法）：

| 变量 | 说明 |
| --- | --- |
| `API_PORT` | 宿主对外端口，宿主 3000 被占时改 `3011` 等 |
| `TRUST_PROXY` | 直连为 `false`；挂在 Nginx/Caddy 之后必须 `true` |
| `DB_PASSWORD` / `DB_ROOT_PASSWORD` | 应用密码 / root 密码，**只在首次初始化时生效** |
| `DB_NAME` / `DB_USER` | 库名、业务账号，默认 `mytool` |
| `APP_SECRET_MASTER_KEY` | 64 位 hex，加密小程序 appSecret |
| `AES_SHARED_KEY` | 64 位 hex，**必须与小程序端内置 key 完全一致**，否则客户端解不开下发的密钥 |
| `ADMIN_TOKEN` | 管理端 `X-Admin-Token`，≥ 16 位 |
| `DEEPSEEK_API_KEY`、`SILICON_FLOW_API_KEY` | 下发给客户端 |
| `BAIDU_ASR_APPID/API_KEY/SECRET_KEY` | 下发给客户端 |
| `WECHAT_APP_SECRET` | 小程序 appSecret，仅种子脚本写库用，不会下发给客户端、不落日志 |

`TZ` 保持 `Asia/Shanghai`：业务日（额度重置、兑换过期、日志归档）按北京时间算，与进程时区无关。

权限收紧，避免 `.env` 被同机其他账号读到：

```bash
chmod 600 .env   # 执行 docker compose 的运维账号必须是 .env 属主
```

### 3.3 构建镜像

```bash
docker compose build
```

构建阶段会 `npm ci` 并编译 TypeScript；首次约 2~5 分钟。
Dockerfile 里安装依赖带 `--ignore-scripts`：`msedge-tts` 的 `preinstall` 是 `npx only-allow pnpm`，
在 npm 下会临时联网下载并直接以退出码 1 失败，必须跳过；本仓库依赖全是纯 JS，无 native 编译产物。
**新增需要编译脚本的依赖时不能简单删掉这个参数**，见 `server/Dockerfile` 注释。

若生产机不能访问 npm 源，改用"构建机产出镜像"（见 §7.2）。

### 3.4 启动依赖并等健康

```bash
docker compose up -d mysql redis --wait
docker compose ps
```

`STATUS` 出现 `(healthy)` 再继续。首次初始化 MySQL 约 20~40 秒。

### 3.5 建表与种子（只需首部署执行）

```bash
docker compose run --rm --no-deps api node dist/scripts/migration.js run
docker compose run --rm --no-deps api node dist/scripts/seed.js
```

- `migration run`：建 13 张表，输出 `migration.run applied`。
- `seed`：写入 16 个系统配置键与小程序记录；**非破坏性、可重复执行**，已存在的键跳过，不会覆盖管理端改过的值。
- 种子依赖 `WECHAT_APP_SECRET` 与 `APP_SECRET_MASTER_KEY`，这两个变量之后不要随意更换（换了种子记录里的 appSecret 就解不开）。

### 3.6 启动 API

```bash
docker compose up -d --wait
docker compose ps
```

预期三个服务均 `(healthy)`。

### 3.7 部署验收（必须全过才算完成）

```bash
# 先把 .env 读进当前 shell：API_PORT / ADMIN_TOKEN 都在里面
set -a; . ./.env; set +a
PORT=${API_PORT:-3000}

APPID=$(docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "select app_id from $MYSQL_DATABASE.mini_apps limit 1" 2>/dev/null')
[ -n "$APPID" ] || { echo "未取到 appId：确认 mysql 已 healthy 且 §3.5 的 seed 已执行"; exit 1; }

# 1) 健康检查：status/db/redis 必须都是 ok
curl -fsS "http://127.0.0.1:${PORT}/api/v1/health"

# 2) 配置接口：应返回 code:0
curl -fsS -H "X-App-Id: ${APPID}" "http://127.0.0.1:${PORT}/api/v1/config?key=default_daily_quota"

# 3) 未登录必须被拦（应得 401 与 code:-2）
curl -s -o /dev/null -w '%{http_code}\n' -H "X-App-Id: ${APPID}" "http://127.0.0.1:${PORT}/api/v1/users/me"

# 4) 管理端鉴权（应得 200 与 code:0）
curl -fsS -H "X-Admin-Token: ${ADMIN_TOKEN}" "http://127.0.0.1:${PORT}/api/v1/admin/stats?appId=${APPID}"
```

四个结果依次为：`{"status":"ok","db":"ok","redis":"ok",...}`、`{"code":0,...}`、`401`、`{"code":0,...}`。

---

## 4. 反向代理（TLS）

小程序要求 HTTPS。Nginx 示例（证书路径按实际替换）：

```nginx
server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/nginx/ssl/api.example.com.pem;
    ssl_certificate_key /etc/nginx/ssl/api.example.com.key;

    # 音色上传单文件上限 10MB，留余量
    client_max_body_size 12m;

    location /api/ {
        proxy_pass http://127.0.0.1:3011;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Edge TTS / LLM 代理可能较慢
        proxy_connect_timeout 10s;
        proxy_read_timeout    120s;
        proxy_send_timeout    120s;
    }
}
```

改完必须同步两处，否则限流会失真（所有用户被当成同一个 IP）：

1. `.env` 里 `TRUST_PROXY=true`，然后 `docker compose up -d api` 重建容器；
2. Nginx 里 `X-Forwarded-For` 用 `$proxy_add_x_forwarded_for`，只信任一层反代（应用侧写死 `trust proxy = 1`）。

防火墙只放行 80/443；`3011`、`13306`、`16379` 已绑回环，不要额外放开。

```bash
ufw allow 80,443/tcp
ufw deny 3011/tcp; ufw deny 13306/tcp; ufw deny 16379/tcp
```

---

## 5. 日常运维

### 5.1 发布新版本

```bash
cd /opt/mytool/server

# 1) 备份当前镜像，供回滚（见 §5.2）
docker tag mytool-server:latest mytool-server:backup-$(date +%Y%m%d%H%M)

# 2) 备份数据库（强烈建议，见 §6.1）
./scripts/backup-db.sh

# 3) 更新代码（分支按团队约定，当前仓库为 master；有 release 分支时用它）
BRANCH=${DEPLOY_BRANCH:-master}
git fetch --all && git checkout "$BRANCH" && git pull --ff-only

# 4) 构建新镜像
docker compose build

# 5) 先跑迁移（新代码的迁移脚本在新镜像里）
docker compose run --rm --no-deps api node dist/scripts/migration.js run

# 6) 滚动重建并等健康
docker compose up -d --wait
docker compose ps
```

顺序不能颠倒：**先备份 → 再构建 → 再迁移 → 最后重启**。
迁移失败时不要启动新容器，直接回滚（§5.2），数据库迁移用 `migration.js revert` 只回退一步，且要在确认业务影响后执行。

### 5.2 回滚

镜像回滚（代码问题）：

```bash
docker images | grep mytool-server            # 找到备份 tag
docker tag mytool-server:backup-202612091030 mytool-server:latest
docker compose up -d --wait
docker compose ps
```

数据库回滚（迁移写坏数据）：用 §6.2 的备份恢复，再按上一步回退镜像。
**恢复会覆盖现有数据，执行前先确认备份时间点。**

### 5.3 停机与重启

```bash
docker compose stop            # 停服务，保留容器与数据
docker compose restart api     # 只重启 API
docker compose down            # 删容器，保留数据卷
docker compose down -v         # 危险：连数据卷一起删，生产禁用
```

### 5.4 日志

```bash
docker compose logs -f --tail=200 api        # 跟日志
docker compose logs --since 1h api | grep '"level":"error"'   # 只看错误
docker compose logs --tail=100 mysql
```

日志是单行 JSON，关键字段：

| 字段 | 含义 |
| --- | --- |
| `where` / `what` | 位置与动作，例 `bootstrap/server-started`、`migration.run/applied` |
| `context` | 请求参数、方法、路径等上下文 |
| `result` | 结果，含 HTTP 状态码、耗时 |
| `error` | 错误对象（堆栈、驱动错误码） |
| `traceId` | 单次请求追踪号，客户端报错时按它查 |
| `appId` | 多租户标识 |

日志轮转已在 compose 中配置（api 10MB×5、mysql/redis 10MB×3），无需额外 logrotate。

---

## 6. 备份与恢复

### 6.1 备份 MySQL（建议每日）

```bash
cd /opt/mytool/server
./scripts/backup-db.sh
```

脚本行为：`mysqldump --single-transaction --routines --triggers` → gzip → 原子落盘到 `/opt/backup/mytool/mytool-YYYY-MM-DD-HHMM.sql.gz`，
并对产物做 `gzip -t` 校验，失败自动清理半成品、退出码非 0。

可调参数（环境变量，不必改脚本）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BACKUP_DIR` | `/opt/backup/mytool` | 备份目录 |
| `RETENTION_DAYS` | `14` | 保留天数，超期自动删除本脚本命名的旧备份 |
| `COMPOSE_SERVICE` | `mysql` | compose 服务名，多实例机器可改 |

```bash
BACKUP_DIR=/data/backup RETENTION_DAYS=30 ./scripts/backup-db.sh
```

`--single-transaction` 保证 InnoDB 一致性快照，不锁表。

### 6.2 恢复 MySQL

```bash
cd /opt/mytool/server
ls -lt /opt/backup/mytool | head
gunzip -c /opt/backup/mytool/mytool-2026-12-09-1030.sql.gz \
  | docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
docker compose restart api
```

Redis 只存登录会话、限流计数与配置缓存，丢失影响为"全部用户需重新登录"，可不备份；如需重建：

```bash
docker compose stop redis
docker compose rm -f redis
docker volume rm mytool-server_redis-data
docker compose up -d redis --wait
```

### 6.3 每日备份定时任务（crontab -e）

```cron
30 3 * * * cd /opt/mytool/server && ./scripts/backup-db.sh >> /var/log/mytool-backup.log 2>&1
```

保留期清理已内置在脚本里（`RETENTION_DAYS`），不需要额外的 `find` 任务；备份结果查 `/var/log/mytool-backup.log`。

---

## 7. 特殊场景

### 7.1 宿主端口冲突

现象：`docker compose up` 报 `Bind for 127.0.0.1:3000 failed: port is already allocated`。

```bash
ss -lntp | grep :3000          # 确认占用者，不要盲杀其它项目的进程
vi .env                        # 改 API_PORT=3011
docker compose up -d api       # 容器内仍监听 3000，healthcheck 不受影响
```

MySQL/Redis 的宿主回环端口同理，改 `.env` 的 `MYSQL_HOST_PORT` / `REDIS_HOST_PORT` 后 `docker compose up -d` 重建。

### 7.2 生产机不能联网构建

在可联网的构建机执行：

```bash
cd server
docker compose build
docker save mytool-server:latest | gzip > mytool-server.tar.gz
scp mytool-server.tar.gz ops@prod:/opt/mytool/
```

生产机：

```bash
gunzip -c /opt/mytool/mytool-server.tar.gz | docker load
cd /opt/mytool/server
docker compose up -d --wait        # 有现成镜像时不会再构建
```

### 7.3 修改数据库密码

`DB_PASSWORD` / `DB_ROOT_PASSWORD` 参与 MySQL **首次初始化**；数据卷已存在时改 `.env` 只会让应用连不上。正确顺序：

```bash
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "ALTER USER \"$MYSQL_USER\"@\"%\" IDENTIFIED BY \"新密码\"; ALTER USER \"root\"@\"%\" IDENTIFIED BY \"新密码\";"'
vi .env                                         # 同步新密码
docker compose up -d --wait                     # 重建 api 使新环境变量生效
```

全新机器重装时才可以直接改 `.env`。

---

## 8. 故障排查

| 现象 | 排查 | 处置 |
| --- | --- | --- |
| api 容器反复重启 | `docker compose logs --tail=50 api` | 多为环境变量校验失败，日志含 `环境变量校验失败` 与具体变量名，补齐 `.env` 后 `docker compose up -d api` |
| `docker compose build` 报 `command sh -c npx only-allow pnpm` | Dockerfile 被改回未跳过安装脚本 | 用仓库里的 `server/Dockerfile`（依赖安装带 `--ignore-scripts`），不要手工删参数 |
| 构建卡在 `npm ci` / `ETIMEDOUT` | `curl -I https://registry.npmjs.org` | 配 npm 代理或改走 §7.2 的镜像导入 |
| `(unhealthy)` 但进程在 | `docker compose exec api curl -fsS http://127.0.0.1:3000/api/v1/health` | 看返回里 `db`/`redis` 哪个是 `error` |
| health 返回 `degraded` | 同上 | `db:error` → 查 mysql 容器与密码；`redis:error` → `docker compose logs redis` |
| `Access denied for user` | `docker compose exec -T mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" -e "select 1"'` | 密码与初始化时不一致，按 §7.3 改库内密码 |
| `Bind for ... failed` | `ss -lntp \| grep -E ':(3000\|13306\|16379)\b'` | 按 §7.1 改 `API_PORT` |
| 客户端全部 401 `code:-2` | `docker compose logs api \| grep auth` | Redis 被清空或 token 过期，属正常，重新登录即可 |
| 客户端 429 | 日志 `rl:{appId}` | 限流触发，接口本身正常；确认是否被刷 |
| 上传音色报 413 | 反代 `client_max_body_size` | 调到 `12m` |
| 限流对所有用户生效为同一 IP | 反代后 `TRUST_PROXY` 仍为 `false` | 设 `TRUST_PROXY=true` 并重建 api |
| 磁盘满 | `df -h`、`docker system df` | `docker image prune`（不带 `-a`，避免删掉 rollback 用的备份 tag）、旧备份按 `RETENTION_DAYS` 清理 |

---

## 9. 安全清单（上线前逐项确认）

- [ ] `.env` 权限 `600`，未提交到 git（`.gitignore` 已含 `.env`）
- [ ] `DB_PASSWORD`、`DB_ROOT_PASSWORD`、`ADMIN_TOKEN`、`DEEPSEEK_API_KEY`、`SILICON_FLOW_API_KEY`、`WECHAT_APP_SECRET` 全部换成现场生成值
- [ ] `AES_SHARED_KEY` 与小程序端内置 key 一致
- [ ] `TRUST_PROXY` 与实际拓扑匹配（有反代 `true`，直连 `false`）
- [ ] 只剩 80/443 对外；`3011/13306/16379` 仅回环
- [ ] `docker compose ps` 三服务 healthy
- [ ] §3.7 验收四项全部通过
- [ ] 每日备份定时任务已生效，并**实际演练过一次恢复**（§6.2）

---

## 10. 相关文档

- 服务端总览与接口清单：`server/README.md`
- 接口测试用例：`server/docs/interface-test-cases.md`
- 业务侧部署与运维手册（ICP 备案、上线阶段、客户端转译、验收标准）：`packages/saygoodlight/docs/self-hosted-backend.md`
- 迁移设计与偏差记录：`docs/superpowers/specs/`
- 日志规范：`packages/saygoodlight/log-std.md`
