# 部署与运维手册（server/）

本手册是**执行说明**：面向第一次上手的运维，按 STEP 顺序复制命令即可完成安装、验收、升级与排障。
开发侧设计说明见 `server/README.md`，本手册不讲代码，只讲"在服务器上敲什么、看到什么算成功、失败怎么办"。

**命令约定**

- 所有命令都在**服务器**上执行，默认使用 `root` 账号；若用普通账号，每条 `docker` / `apt` 命令前加 `sudo`。
- 代码中的 `<尖括号>` 是占位符，必须替换成实际值（例：`<服务器IP>`、`api.example.com`）。
- 以 `#` 开头的是注释，不要输入。
- 每条命令后面都有"预期结果"，**结果不对就不要继续下一步**，先看该步骤的"失败怎么办"，或查 §7 故障排查。

**目录约定**

| 位置 | 内容 |
| --- | --- |
| `/opt/mytool` | 代码仓库根目录（STEP 3 创建） |
| `/opt/mytool/server` | 后端目录，**绝大部分命令都在这里执行** |
| `/opt/mytool/server/.env` | 运行配置（含所有密码，权限 600） |
| `/opt/backup/mytool` | 数据库备份落盘目录（STEP 13 创建） |

---

## 0. 动手前先凑齐这些资料

缺任何一项都会卡在某一步，建议先全部拿到再开始。

| 资料 | 从哪里拿 | 用在哪 |
| --- | --- | --- |
| 服务器 | 云厂商控制台，Ubuntu 22.04/24.04 或 Debian 12，2 核 4G、磁盘 ≥ 20G | 全部步骤 |
| 域名 + ICP 备案 | 域名服务商；**微信要求 HTTPS 且已备案** | STEP 12 |
| 代码仓库地址 | 找开发要 git 地址（或要一个源码压缩包） | STEP 3 |
| 小程序 AppID | 微信公众平台 → 开发管理 → 开发设置 | STEP 5 核对 |
| 小程序 AppSecret | 同上（只显示一次，生成后立即保存） | STEP 5 |
| DeepSeek API Key | DeepSeek 开放平台 | STEP 5 |
| 硅基流动 API Key | SiliconFlow 控制台 | STEP 5 |
| 百度语音 APPID / API Key / Secret Key | 百度智能云 → 语音技术 | STEP 5 |

**你不需要安装 Node.js / npm**，编译在 Docker 镜像里完成。

**要用的文件都在仓库里**，克隆下来即可，不需要额外拷贝：`server/.env.example`（配置模板）、`server/docker-compose.yml`（编排）、`server/Dockerfile`（镜像）、`server/scripts/backup-db.sh`（备份脚本）、本手册 `server/docs/deployment.md`。

> 先看 §1 了解部署后的样子，然后从 **STEP 1** 开始，按顺序做，不要跳步。

---

## 1. 部署完成后是什么样

```
公网 443
  │
Nginx（HTTPS 终止 + 反向代理）
  │  127.0.0.1:${API_PORT}
  ▼
api 容器（NestJS，容器内固定 3000）
  ├── mysql 容器   127.0.0.1:13306 → 3306
  └── redis 容器   127.0.0.1:16379 → 6379
```

| 服务 | 容器内端口 | 宿主端口（只绑回环） | 是否对公网 |
| --- | --- | --- | --- |
| `api` | 3000 | `API_PORT`（默认 3000） | 否，只经 Nginx 对外 |
| `mysql` | 3306 | `MYSQL_HOST_PORT`（默认 13306） | 否 |
| `redis` | 6379 | `REDIS_HOST_PORT`（默认 16379） | 否 |

- 三个容器都带 `restart: unless-stopped`，服务器重启后自动拉起（前提 Docker 已 `systemctl enable`）。
- 数据在命名卷 `mytool-server_mysql-data`、`mytool-server_redis-data`，删容器不丢数据；`docker compose down -v` 会丢，生产禁止。

---

## 2. 首次安装（STEP 1 → STEP 14）

全程约 30~60 分钟，主要时间花在拉依赖和等数据库初始化。

### STEP 1 登录服务器，确认系统

```bash
ssh root@<服务器IP>
cat /etc/os-release
uname -m
free -h
df -h /
```

预期：`ID=ubuntu` 或 `debian`；`x86_64`；内存 ≥ 2G（建议 4G）；`/` 可用空间 ≥ 20G。

失败怎么办：系统不是 Debian/Ubuntu 或架构是 arm 且镜像不兼容，找开发确认；磁盘不足先扩容再继续。

### STEP 2 安装 Docker 与 Compose 插件

先看是否已安装：

```bash
docker --version && docker compose version
```

两条都打印版本（Compose 需 v2.17 以上）就跳到 STEP 3。否则执行（Ubuntu 用 `ubuntu`，Debian 把两处 `ubuntu` 换成 `debian`）：

```bash
apt-get update
apt-get install -y ca-certificates curl gnupg git openssl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://mirrors.aliyun.com/docker-ce/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
```

预期：

```bash
docker --version          # Docker version 2x.x
docker compose version    # Docker Compose version v2.2x.x
docker run --rm hello-world   # 打印 Hello from Docker!
```

失败怎么办：公钥或软件源下载失败说明出网受限，换 `https://download.docker.com` 或公司内网镜像；`docker run` 报 `Cannot connect` 说明 daemon 没起，执行 `systemctl start docker`。

### STEP 3 把代码放到 `/opt/mytool`

方式 A（有 git 权限，推荐）：

```bash
mkdir -p /opt
git clone <仓库地址> /opt/mytool
```

方式 B（拿不到 git 权限，从开发机上传）。在**开发机**执行：

```bash
tar czf mytool.tar.gz --exclude='.git' --exclude='node_modules' --exclude='dist' mytool
scp mytool.tar.gz root@<服务器IP>:/opt/
```

在**服务器**执行：

```bash
cd /opt && tar xzf mytool.tar.gz && mv mytool /opt/mytool 2>/dev/null || true
ls /opt/mytool
```

预期：打印出 `PROJECT_GUIDE.md  packages  scripts  server` 等内容。

失败怎么办：`Permission denied` 说明当前账号无写权限，用 root 或在命令前加 `sudo`；私有仓库要先配部署密钥。

### STEP 4 进入后端目录，确认文件齐全

```bash
cd /opt/mytool/server
ls -1 Dockerfile docker-compose.yml package.json .env.example scripts/backup-db.sh docs/deployment.md
```

预期：6 个路径全部打印，无 `No such file`。

失败怎么办：缺文件说明代码没拉全，回到 STEP 3 重新拉取，不要手工补文件。

### STEP 5 生成并填写 `server/.env`

```bash
cd /opt/mytool/server
cp .env.example .env
chmod 600 .env
```

生成 4 个随机值（**每条命令输出一行，先复制到记事本，马上要粘贴进 .env**）：

```bash
openssl rand -hex 32   # 第 1 条 → APP_SECRET_MASTER_KEY
openssl rand -hex 32   # 第 2 条 → DB_PASSWORD
openssl rand -hex 32   # 第 3 条 → DB_ROOT_PASSWORD
openssl rand -hex 24   # 第 4 条 → ADMIN_TOKEN
```

打开编辑：

```bash
vi .env
```

按 `i` 进入编辑，改完按 `Esc`，输入 `:wq` 回车保存。逐项填写：

| 变量 | 怎么填 |
| --- | --- |
| `NODE_ENV` | 改成 `production` |
| `API_PORT` | 对外的宿主端口，默认 `3000`；被占用就改 `3011` |
| `TRUST_PROXY` | 暂时保持 `false`；**STEP 12 配好 HTTPS 反代后改 `true`** |
| `TZ` | 不要动，保持 `Asia/Shanghai` |
| `DB_PASSWORD` | 粘贴第 2 条随机值 |
| `DB_ROOT_PASSWORD` | 粘贴第 3 条随机值 |
| `DB_NAME` / `DB_USER` | 保持 `mytool` |
| `APP_SECRET_MASTER_KEY` | 粘贴第 1 条随机值（**64 位 hex**） |
| `AES_SHARED_KEY` | **不要改**。必须与小程序端内置 key 一致，模板里已是正确值 |
| `ADMIN_TOKEN` | 粘贴第 4 条随机值（≥16 位） |
| `DEEPSEEK_API_KEY` / `SILICON_FLOW_API_KEY` | 填 §0 拿到的 key |
| `BAIDU_ASR_APPID` / `BAIDU_ASR_API_KEY` / `BAIDU_ASR_SECRET_KEY` | 填 §0 拿到的三项 |
| `WECHAT_APP_SECRET` | 填小程序 AppSecret |
| `TCB_ENV_ID` / `TCB_SECRET_ID` / `TCB_SECRET_KEY` | 留空（仅开发机迁移用） |

填写规则：`=` 两边**不要加空格、不要加引号**，一行一个；值里不能有空格。

自查（三条都要符合预期）：

```bash
# 1) 必填项不能为空：应无输出
grep -nE '^(DEEPSEEK_API_KEY|SILICON_FLOW_API_KEY|BAIDU_ASR_APPID|BAIDU_ASR_API_KEY|BAIDU_ASR_SECRET_KEY|WECHAT_APP_SECRET|ADMIN_TOKEN|DB_PASSWORD|DB_ROOT_PASSWORD|APP_SECRET_MASTER_KEY)=$' .env

# 2) AES key 必须与模板一致：应打印 "AES key 一致"
diff <(grep '^AES_SHARED_KEY=' .env) <(grep '^AES_SHARED_KEY=' .env.example) && echo "AES key 一致"

# 3) ADMIN_TOKEN 长度 ≥ 16：应打印 ≥16
awk -F= '/^ADMIN_TOKEN=/{print length($2)}' .env
```

失败怎么办：有输出说明还有空值没填；`AES key 一致` 没打印说明误改了 AES 行，从 `.env.example` 复制回来；后端启动时还会再校验一次，日志会明确指出哪个变量非法。

> 小程序 AppID 是写死在代码里的（`server/src/database/seeds/seed-mini-apps.ts` 中 `wx7101ac8682147df6`）。
> 如果你的小程序 AppID 不是它，**现在**改这一行再构建，否则 STEP 8 写进库的接入方是错的。

### STEP 6 构建镜像

```bash
cd /opt/mytool/server
docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
```

首次约 2~5 分钟（有缓存时几秒）。预期最后出现 `api  Built`（旧版输出为 `naming to docker.io/library/mytool-server:latest done`）。

失败怎么办：

- 卡在 `npm ci` / `ETIMEDOUT` → 网络访问不了 npm 源，换 `NPM_REGISTRY=https://registry.npmjs.org` 或走 §7.2 的"构建机出镜像"。
- 报 `command sh -c npx only-allow pnpm` → Dockerfile 被改过，恢复仓库里的 `server/Dockerfile`（依赖安装必须带 `--ignore-scripts`），不要手工删参数。

### STEP 7 启动 MySQL 与 Redis

```bash
cd /opt/mytool/server
docker compose up -d --wait mysql redis
docker compose ps
```

预期 `docker compose ps` 中 mysql、redis 的 `STATUS` 都是 `Up ... (healthy)`。首次初始化 MySQL 约 20~40 秒，`--wait` 会等到健康为止。

失败怎么办：

- 报 `port is already allocated` → 宿主端口被别的程序占用，见 §7.1。
- 一直 `unhealthy` → 看日志 `docker compose logs --tail=50 mysql`；常见是 `.env` 里 `DB_ROOT_PASSWORD` 为空或含空格。
- 之后再改 `DB_PASSWORD` / `DB_ROOT_PASSWORD` **不会生效**，还会导致连不上，必须按 §7.3 改库内密码。

### STEP 8 建表并写入初始数据（只需首次，可重复执行）

```bash
cd /opt/mytool/server
docker compose run --rm --no-deps api node dist/scripts/migration.js run
docker compose run --rm --no-deps api node dist/scripts/seed.js
```

预期：

- 第一条输出 `{"component":"migration-cli","what":"applied","context":{"count":1,...}}`（首次执行 1 个迁移、建 13 张表；重复执行为 `count:0`）。
- 第二条输出 `seed.cli completed`，`inserted` 合计 17（16 个系统配置键 + 1 条小程序接入方；重复执行为 `skipped`）。

说明：两条命令都幂等，失败可原样重跑；种子不会覆盖管理端改过的配置。

失败怎么办：

- `ECONNREFUSED` → MySQL 还没就绪，`docker compose ps` 确认 healthy 后重跑。
- 报缺少 `WECHAT_APP_SECRET` / `APP_SECRET_MASTER_KEY` → 回 STEP 5 补齐，这两个值之后不要随意更换（换了已入库的 appSecret 解不开）。

### STEP 9 启动 API

```bash
cd /opt/mytool/server
docker compose up -d --wait
docker compose ps
docker compose logs --tail=30 api
```

预期：三个服务都 `(healthy)`；日志最后有 `server-started`，并显示监听 `0.0.0.0:3000`。

失败怎么办：容器反复重启基本是 `.env` 不合法，日志里会写 `环境变量校验失败（缺失或非法时禁止启动）` 和具体变量名，补齐后 `docker compose up -d api`。

### STEP 10 验收（四条全过才算装好）

```bash
cd /opt/mytool/server
set -a; . ./.env; set +a
PORT=${API_PORT:-3000}

APPID=$(docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "select app_id from $MYSQL_DATABASE.mini_apps limit 1" 2>/dev/null')
echo "APPID=${APPID}"

curl -fsS "http://127.0.0.1:${PORT}/api/v1/health"
curl -fsS -H "X-App-Id: ${APPID}" "http://127.0.0.1:${PORT}/api/v1/config?key=default_daily_quota"
curl -s -o /dev/null -w '%{http_code}\n' -H "X-App-Id: ${APPID}" "http://127.0.0.1:${PORT}/api/v1/users/me"
curl -fsS -H "X-Admin-Token: ${ADMIN_TOKEN}" "http://127.0.0.1:${PORT}/api/v1/admin/stats?appId=${APPID}"
```

预期四条结果依次为：

```
{"status":"ok","db":"ok","redis":"ok",...}
{"code":0,"config":5}
401
{"code":0,...}
```

失败怎么办：`APPID` 为空说明 STEP 8 的 seed 没成功；health 里 `db`/`redis` 有一个是 `error` 见 §7 排查表；管理端那条返回 403 说明 `ADMIN_TOKEN` 与 `.env` 不一致（`set -a` 没生效就重新执行本节命令）。

### STEP 11 防火墙

```bash
ufw allow 22/tcp
ufw allow 80,443/tcp
ufw --force enable
ufw status
```

预期只看到 22、80、443 三条 `ALLOW`。云服务器还要在**云厂商安全组**里放行 80、443（22 按需）。

不要放行 `3000` / `13306` / `16379`：它们只绑 127.0.0.1，本来就不该对外。

### STEP 12 配 HTTPS 反向代理

小程序只认 HTTPS。安装 Nginx 与证书工具：

```bash
apt-get install -y nginx certbot python3-certbot-nginx
```

先放行域名解析：把 `api.example.com` 的 A 记录指向 `<服务器IP>`，用下面命令确认已生效（应返回本机 IP）：

```bash
getent hosts api.example.com
```

写站点配置（`API_PORT` 与你 `.env` 一致，默认 3000）：

```bash
vi /etc/nginx/sites-available/mytool-api.conf
```

内容：

```nginx
server {
    listen 80;
    server_name api.example.com;

    # 音色上传单文件上限 10MB，留余量
    client_max_body_size 12m;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Edge TTS / 大模型可能较慢
        proxy_connect_timeout 10s;
        proxy_read_timeout    120s;
        proxy_send_timeout    120s;
    }
}
```

启用并检查：

```bash
ln -sf /etc/nginx/sites-available/mytool-api.conf /etc/nginx/sites-enabled/
nginx -t
systemctl reload nginx
```

申请证书（自动改写成 443 并配置跳转）：

```bash
certbot --nginx -d api.example.com
```

**然后必须切 TRUST_PROXY**，否则限流会把所有用户当成同一个 IP：

```bash
cd /opt/mytool/server
sed -i 's/^TRUST_PROXY=.*/TRUST_PROXY=true/' .env
docker compose up -d api
```

验收（替换成你的域名）：

```bash
curl -fsS https://api.example.com/api/v1/health
```

预期 `{"status":"ok","db":"ok","redis":"ok",...}`。

失败怎么办：`502` → api 没起或端口不一致（`docker compose ps`、`grep API_PORT .env`）；证书失败多为域名未解析或 80 端口未放行；`413` → `client_max_body_size` 没生效，`nginx -t` 后 `systemctl reload nginx`。

### STEP 13 每日自动备份

```bash
mkdir -p /opt/backup/mytool
cd /opt/mytool/server
./scripts/backup-db.sh
ls -lt /opt/backup/mytool | head -3
```

预期生成 `mytool-YYYY-MM-DD-HHMM.sql.gz`，且脚本以退出码 0 结束（`echo $?` 为 0）。

加入定时任务：

```bash
crontab -e
```

末尾加一行（每天 03:30，日志留存）：

```cron
30 3 * * * cd /opt/mytool/server && ./scripts/backup-db.sh >> /var/log/mytool-backup.log 2>&1
```

预期：次日 `ls -lt /opt/backup/mytool` 出现新文件；异常看 `/var/log/mytool-backup.log`。保留天数由脚本内 `RETENTION_DAYS`（默认 14 天）控制，会自动删旧备份。

### STEP 14 交付前检查

逐项打勾，任何一项不满足都不算交付：

- [ ] STEP 10 四条验收全过
- [ ] STEP 12 的 `https://api.example.com/api/v1/health` 返回 ok
- [ ] `.env` 权限 600，`ls -l /opt/mytool/server/.env` 显示 `-rw-------`
- [ ] `.env` 与 `/opt/backup` 已另外保存一份到安全位置（换机器就靠它）
- [ ] `docker compose ps` 三服务 healthy
- [ ] 备份定时任务已生效，且**实际演练过一次恢复**（§6.2）
- [ ] 已把 `api.example.com` 交付给小程序开发，用于配置请求域名

---

## 3. 一键部署脚本（重装或重复部署时用）

仓库根目录的 `scripts/deploy.sh` 把 **STEP 5~STEP 10** 串成一条命令，适合以下场景：

- 服务器重装、换机器，代码已在 `/opt/mytool`，不想再手工敲一遍；
- 同一台机重复部署（改端口、换机器目录），脚本幂等，重复执行不破坏数据。

首次装机也能用，但它**不替代本手册**：不装 Nginx/证书、不动防火墙、不建备份定时任务，这些仍按 STEP 11~13 做。

```bash
cd /opt/mytool
SKIP_SYSTEM_INIT=1 SKIP_DOCKER_INSTALL=1 \
DEEPSEEK_API_KEY=... SILICON_FLOW_API_KEY=... \
BAIDU_ASR_APPID=... BAIDU_ASR_API_KEY=... BAIDU_ASR_SECRET_KEY=... \
WECHAT_APP_SECRET=... \
API_PORT=3011 bash scripts/deploy.sh
```

它按顺序做：配置自检 → 端口检查 → 构建 → 起 MySQL/Redis → 迁移 → 种子 → 起 api → 接口验收 → 打印部署摘要。
输出里每一步都是 `[ OK ]` 才算结束；中途失败会说明原因并以非 0 退出。

常用参数（都可不填）：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `API_PORT` / `MYSQL_HOST_PORT` / `REDIS_HOST_PORT` | 3000 / 13306 / 16379 | 宿主端口 |
| `STACK_NAME` | `mytool-server` | compose 项目名，决定容器与数据卷前缀 |
| `NPM_REGISTRY` | `https://registry.npmmirror.com` | 构建期 npm 源 |
| `TRUST_PROXY` | 沿用 `.env` | 挂反代后传 `1` |
| `DB_PASSWORD` / `DB_ROOT_PASSWORD` / `APP_SECRET_MASTER_KEY` / `ADMIN_TOKEN` | 复用或自动生成 | 数据卷已存在时强制复用，避免 Access denied |
| `AES_SHARED_KEY` | 取 `.env` / `.env.example` | **绝不随机生成**，必须与小程序内置 key 一致 |
| `SKIP_BUILD` / `SKIP_MIGRATION` / `SKIP_SEED` / `SKIP_VERIFY` | `0` | 置 `1` 跳过对应步骤 |
| `FORCE` | `0` | 置 `1` 才允许强杀端口占用进程（默认只报错） |

产物：`server/.env`（600，每次执行前备份为 `.env.bak.<时间戳>`）、`/opt/mytool/.secrets.env`（600，自动生成/复用的密钥，**必须和 `.env` 一起离线保存**）。

脚本会主动中止而不是硬闯的四种情况：已有数据卷但 `.env` 丢失（密码未知）、`AES_SHARED_KEY` 格式非法、第三方 key 缺失、端口被非本项目进程占用（未开 `FORCE`）。

---

## 4. 日常升级（发布新版本）

### 4.1 标准流程：合并到 `main` 即自动发布

改动落在 `server/**`（或发布脚本、工作流本身）并合并到 `main` 后，GitHub Actions 自动完成：

1. **CI**（`.github/workflows/ci.yml`）：类型检查、Lint、单元测试、编译、镜像构建，任一失败即停；
2. **发布**（`.github/workflows/deploy.yml`）：CI 全绿后 SSH 到服务器；若服务器缺 `server/.env` 且配置了 `SERVER_ENV` Secret，先落盘（已存在则跳过，绝不覆盖），再执行仓库里的 `scripts/cd-release.sh`。

服务器脚本按固定顺序执行，任一步失败都会**自动回滚到上一版镜像**：

```
加锁（同一时间只允许一个发布）
→ 前置检查（.env / Docker / 端口）
→ 同步代码（git fetch + reset 到目标提交）
→ 确认 MySQL/Redis → 备份数据库
→ 保存回滚镜像 → 构建新镜像 → 数据库迁移 → 种子
→ 启动 api 并等健康 → 接口验收 → 写发布标记 .release
```

- 全程日志：GitHub Actions 页面 + 服务器 `/var/log/mytool-cd.log`。
- 发布期间不要在服务器上改代码或执行 `docker compose`；脚本检测到服务器仓库有未提交的**跟踪文件**会拒绝发布（确认可丢弃时传 `FORCE_RESET=1`）。
- 回滚镜像保留 5 个（`mytool-server:rollback-<时间戳>`），由脚本自动清理旧标签。

### 4.2 一次性配置（新服务器 / 换仓库时做一次）

**前提**：SSH 用户能免密执行 `docker`，服务器仓库目录已 clone（目录不存在时发布脚本会拒绝）。`server/.env` 有两种来源：

- 已按 STEP 1~10 完成首次安装：文件必须存在且权限 600；
- 全新服务器：配置 `SERVER_ENV` Secret（完整 `.env` 内容），首次发布会自动写入 600；文件已存在时**绝不覆盖**。

在 GitHub 仓库 `Settings → Secrets and variables → Actions` 配置：

| 类型 | 名称 | 说明 |
| --- | --- | --- |
| Secret | `DEPLOY_SSH_HOST` | 服务器 IP 或域名 |
| Secret | `DEPLOY_SSH_USER` | SSH 用户；留空按 `root` |
| Secret | `DEPLOY_SSH_PORT` | SSH 端口；留空按 `22` |
| Secret | `DEPLOY_SSH_KEY` | 部署私钥全文（`-----BEGIN ...`），对应公钥写入服务器 `~/.ssh/authorized_keys` |
| Secret | `DEPLOY_SSH_KNOWN_HOSTS` | 可选。服务器主机公钥（`ssh-keyscan -p <端口> <主机>` 的输出）；不填则每次发布实时扫描 |
| Variable | `DEPLOY_PATH` | 服务器仓库目录；留空按 `/opt/mytool` |
| Variable | `NPM_REGISTRY` | 构建期 npm 源；留空按 `https://registry.npmmirror.com` |
| Secret | `SERVER_ENV` | 可选。首次安装自动写入服务器 `server/.env` 的完整内容（600）；文件已存在时**绝不覆盖**。设置：`gh secret set SERVER_ENV < server/.env` |

命名兼容：
- 已按 `ORACLE_HOST` / `ORACLE_USER` / `ORACLE_PORT` / `ORACLE_SSH_KEY` 命名的 Secrets 可直接使用，工作流优先取 `DEPLOY_SSH_*`，为空时回退到 `ORACLE_*`；
- `DEPLOY_PATH` 放 Variable 或 Secret 都可以。

如需人工审批，可在 `Settings → Environments` 创建 `production` 并配置审批人，再在工作流里启用 `environment`；不需要审批时无需任何 Environment。

`SERVER_ENV` 会把完整运行时密钥加密保存到 GitHub（仓库公开不影响：Actions Secrets 只对拥有写权限的流程可见）。如果不想让 GitHub 长期持有全量密钥，首次落盘成功后执行 `gh secret delete SERVER_ENV`，之后以服务器文件为准；代价是换新服务器时要重新配置。

私钥生成（在开发机执行，公钥追加到服务器）：

```bash
ssh-keygen -t ed25519 -C "github-actions-mytool" -f ~/.ssh/mytool-ci -N ""
ssh-copy-id -i ~/.ssh/mytool-ci.pub root@<服务器IP>
# 把 ~/.ssh/mytool-ci 的内容整段粘贴到 DEPLOY_SSH_KEY
```

### 4.3 手工发布（Actions 不可用时的兜底）

```bash
ssh root@<服务器IP>
cd /opt/mytool
bash scripts/cd-release.sh                          # 发布 origin/main 最新提交
TARGET_SHA=<40位提交SHA> bash scripts/cd-release.sh  # 发布指定提交
```

脚本头部注释列出了全部开关（`SKIP_BACKUP=1`、`SKIP_SEED=1`、`FORCE_RESET=1` 等），与流水线使用同一套逻辑。

### 4.4 回滚

自动：发布失败时脚本自己回滚，服务保持旧版本，Actions 显示失败原因。

手工（发布成功但业务异常）：见 §5。

---

## 5. 回滚

代码问题（手工回退镜像）：

```bash
cd /opt/mytool/server
docker images | grep 'mytool-server.*rollback-'          # 脚本保存的回滚镜像
docker tag mytool-server:rollback-20261210-103000 mytool-server:latest
docker compose up -d --wait
docker compose ps
```

数据问题（迁移写坏数据）：先按 §6.2 恢复备份，再按上面回退镜像。
**恢复会覆盖当前数据，执行前确认备份时间点。**
数据库迁移只回退一步，且要确认业务影响后再执行：

```bash
docker compose run --rm --no-deps api node dist/scripts/migration.js revert
```

---

## 6. 备份与恢复

### 6.1 手工备份

```bash
cd /opt/mytool/server
./scripts/backup-db.sh
```

脚本行为：`mysqldump --single-transaction --routines --triggers` → gzip → 原子落盘 `/opt/backup/mytool/mytool-YYYY-MM-DD-HHMM.sql.gz` → `gzip -t` 校验，失败自动清理半成品并以非 0 退出（不锁表）。

发布脚本以非 root 用户运行时，如果 `/opt/backup` 不可写，会自动改用 `<仓库目录>/backups`（可用 `BACKUP_DIR` 覆盖）；该目录已加入 `.gitignore`。

可调参数（环境变量）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BACKUP_DIR` | `/opt/backup/mytool` | 备份目录 |
| `RETENTION_DAYS` | `14` | 保留天数，超期自动清理本脚本产生的旧备份 |
| `COMPOSE_SERVICE` | `mysql` | compose 服务名，多实例机器可改 |

### 6.2 恢复（**上线前必须演练一次**）

```bash
cd /opt/mytool/server
ls -lt /opt/backup/mytool | head                 # 选一个备份文件
gunzip -c /opt/backup/mytool/mytool-2026-12-09-1030.sql.gz \
  | docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
docker compose restart api
```

恢复后按 STEP 10 重新验收四条。

Redis 只存登录会话、限流计数与配置缓存，丢失影响是"全部用户需重新登录"，可不备份。需要重建时：

```bash
docker compose stop redis
docker compose rm -f redis
docker volume rm mytool-server_redis-data
docker compose up -d redis --wait
```

### 6.3 备份保留与日志

定时任务见 STEP 13，保留期由 `RETENTION_DAYS` 控制，不需要额外 `find` 清理；结果看 `/var/log/mytool-backup.log`。

---

## 7. 特殊场景

### 7.1 宿主端口冲突

现象：`docker compose up` 报 `Bind for 127.0.0.1:3000 failed: port is already allocated`。

```bash
ss -lntp | grep :3000          # 先看清占用者，不要盲杀别的项目
vi .env                        # 改 API_PORT=3011
docker compose up -d api       # 容器内仍监听 3000，healthcheck 不受影响
```

MySQL/Redis 同理：改 `.env` 的 `MYSQL_HOST_PORT` / `REDIS_HOST_PORT` 后 `docker compose up -d`。

### 7.2 生产机不能联网构建

在能联网的构建机（开发机）执行：

```bash
cd mytool/server
docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
docker save mytool-server:latest | gzip > mytool-server.tar.gz
scp mytool-server.tar.gz root@<服务器IP>:/opt/
```

生产机：

```bash
gunzip -c /opt/mytool-server.tar.gz | docker load
cd /opt/mytool/server
docker compose up -d --wait      # 已有镜像就不会再构建
```

### 7.3 修改数据库密码

`DB_PASSWORD` / `DB_ROOT_PASSWORD` 只在**首次初始化**生效，数据卷已存在时改 `.env` 只会让应用连不上。正确顺序：

```bash
cd /opt/mytool/server
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "ALTER USER \"$MYSQL_USER\"@\"%\" IDENTIFIED BY \"新密码\"; ALTER USER \"root\"@\"%\" IDENTIFIED BY \"新密码\";"'
vi .env                         # 同步写入新密码
docker compose up -d --wait     # 重建 api 使新环境变量生效
```

只有全新机器（还没有数据卷）才可以直接改 `.env`。

---

## 8. 故障排查

| 现象 | 排查命令 | 处置 |
| --- | --- | --- |
| api 反复重启 | `docker compose logs --tail=50 api` | 多为环境变量校验失败，日志含具体变量名，补齐 `.env` 后 `docker compose up -d api` |
| 构建报 `npx only-allow pnpm` | — | Dockerfile 被改过，恢复仓库版本（依赖安装带 `--ignore-scripts`） |
| 构建卡 `npm ci` / `ETIMEDOUT` | `curl -I https://registry.npmmirror.com` | 换 npm 源，或走 §7.2 镜像导入 |
| 容器 `(unhealthy)` 但进程在 | `docker compose exec api curl -fsS http://127.0.0.1:3000/api/v1/health` | 看 `db`/`redis` 哪个 `error` |
| health 返回 `degraded` | 同上 | `db:error` → 查 mysql 与密码；`redis:error` → `docker compose logs redis` |
| `Access denied for user` | `docker compose exec -T mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" -e "select 1"'` | 密码与初始化不一致，按 §7.3 改库内密码 |
| `Bind for ... failed` | `ss -lntp \| grep -E ':(3000\|13306\|16379)\b'` | 按 §7.1 改端口 |
| 客户端全部 401 `code:-2` | `docker compose logs api \| grep auth` | Redis 被清空或 token 过期，重新登录即可 |
| 客户端 429 | `docker compose logs api \| grep 'rl:'` | 限流触发，接口正常；确认是否被刷 |
| 上传音色 413 | 反代配置 | `client_max_body_size 12m;` 后 `nginx -t && systemctl reload nginx` |
| 限流把所有人当一个 IP | `grep TRUST_PROXY .env` | 挂反代必须 `true`，改完 `docker compose up -d api` |
| 磁盘满 | `df -h`、`docker system df` | `docker image prune`（**不要加 `-a`**，会删掉回滚用的备份 tag）；旧备份按 `RETENTION_DAYS` 清理 |
| Actions 发布失败 | Actions 日志 + 服务器 `tail -n 100 /var/log/mytool-cd.log` | 按失败步骤处理；脚本已自动回滚，确认服务健康后重跑 |
| 发布报「另一个发布进程正在运行」 | `ps aux \| grep cd-release` | 等前一次结束；确认僵死后 `kill`，锁随进程释放 |
| 发布报「服务器仓库存在未提交的本地修改」 | `cd /opt/mytool && git status` | 先备份改动；确认可丢弃后 `FORCE_RESET=1` 重跑 |
| Actions 报缺少 Secret | 仓库 Settings → Secrets and variables → Actions | 按 §4.2 补齐后重跑 workflow |
| 发布后仍是旧代码 | `cat /opt/mytool/.release`、`git -C /opt/mytool log -1 --oneline` | 确认发布提交与预期一致；检查 Actions 是否部署了 `main` 最新 SHA |

日志是单行 JSON，常用字段：`where`/`what`（位置与动作）、`context`（请求上下文）、`result`（状态码与耗时）、`error`（堆栈与驱动错误码）、`traceId`（按它查单次请求）、`appId`（接入方）。
轮转已在 compose 配置（api 10MB×5、mysql/redis 10MB×3），无需额外 logrotate。

```bash
docker compose logs -f --tail=200 api
docker compose logs --since 1h api | grep '"level":"error"'
```

---

## 9. 安全清单（上线前逐项确认）

- [ ] `.env` 权限 `600`，未提交到 git（`.gitignore` 已含 `.env*`）
- [ ] `DB_PASSWORD`、`DB_ROOT_PASSWORD`、`ADMIN_TOKEN`、`APP_SECRET_MASTER_KEY` 均为现场生成值
- [ ] `DEEPSEEK_API_KEY`、`SILICON_FLOW_API_KEY`、百度三项、`WECHAT_APP_SECRET` 已填真实值
- [ ] `AES_SHARED_KEY` 与小程序端内置 key 一致
- [ ] `TRUST_PROXY` 与实际拓扑匹配（有反代 `true`，直连 `false`）
- [ ] 对外只开放 80/443；`3000/13306/16379` 仅回环
- [ ] `docker compose ps` 三服务 healthy
- [ ] STEP 10 验收四条全过，STEP 12 HTTPS 健康检查通过
- [ ] 每日备份已生效并**实际恢复演练过一次**
- [ ] `.env` 与 `/opt/backup` 已在第二处安全保存
- [ ] 发布用的 SSH 私钥只存在于 GitHub Secrets，未提交到仓库
- [ ] （可选）需要人工审批时，`production` Environment 已配置审批人
- [ ] 发布权限最小化：`DEPLOY_SSH_USER` 只允许执行 docker 与 git，不用个人日常账号

---

## 10. 相关文档

- 服务端总览与接口清单：`server/README.md`
- 接口测试用例：`server/docs/interface-test-cases.md`
- CI 工作流：`.github/workflows/ci.yml`（类型检查 / Lint / 单测 / 编译 / 镜像构建）
- 发布工作流：`.github/workflows/deploy.yml`（SSH 发布 + 自动回滚）
- 服务器发布脚本：`scripts/cd-release.sh`（流水线与手工发布共用）
- 业务侧部署说明（ICP 备案、上线阶段、客户端转译、验收标准）：`packages/saygoodlight/docs/self-hosted-backend.md`
- 迁移设计与偏差记录：`docs/superpowers/specs/`
- 日志规范：`packages/saygoodlight/log-std.md`
