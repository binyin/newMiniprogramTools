#!/usr/bin/env bash
# ============================================================================
# deploy.sh —— saygoodlight 自有后端一键部署（Ubuntu / Debian 系）
# ============================================================================
# 只负责 server/ 这一个后端（NestJS + MySQL + Redis 三容器），不碰小程序分包。
#
# 流程：
#   环境检查 →（可选）系统初始化 →（可选）安装 Docker → 合并/生成 server/.env
#   → 配置自检 → 端口检查 → 构建镜像 → 起 MySQL+Redis → 数据库迁移 → 种子
#   → 起 api → 健康与鉴权验收 → 部署摘要
#
# 输入参数（全部是环境变量，均有默认值，脚本内不硬编码任何密钥/地址）：
#   DEPLOY_DIR         仓库根目录                     默认：本脚本上一级目录
#   STACK_NAME         compose 项目名（容器前缀/卷前缀）默认 mytool-server
#   API_PORT           宿主 API 端口                   默认 3000
#   MYSQL_HOST_PORT    MySQL 宿主回环端口              默认 13306
#   REDIS_HOST_PORT    Redis 宿主回环端口              默认 16379
#   NPM_REGISTRY       构建期 npm 源                   默认 https://registry.npmmirror.com
#   TRUST_PROXY        1=挂在反代后（写 true）          默认沿用 .env，否则 false
#   TZ_NAME            时区                            默认 Asia/Shanghai
#   HEALTH_TIMEOUT_SECONDS  单步等待超时（秒）          默认 180
#
#   密钥类（优先级：环境变量 > .secrets.env > server/.env > 自动生成/模板默认）：
#     DB_PASSWORD / DB_ROOT_PASSWORD / APP_SECRET_MASTER_KEY / ADMIN_TOKEN
#     AES_SHARED_KEY（必须与小程序端内置 key 一致，绝不随机生成）
#     WECHAT_APP_SECRET
#     DEEPSEEK_API_KEY / SILICON_FLOW_API_KEY / BAIDU_ASR_APPID / BAIDU_ASR_API_KEY / BAIDU_ASR_SECRET_KEY
#
#   跳过开关：SKIP_SYSTEM_INIT=1 SKIP_DOCKER_INSTALL=1 SKIP_BUILD=1
#             SKIP_MIGRATION=1 SKIP_SEED=1 SKIP_VERIFY=1
#   其它：FORCE=1                 端口被占用时强杀占用进程（默认只报错不动手）
#        ALLOW_PLACEHOLDER_KEYS=1 第三方 key 缺失时写占位值（仅内网联调，业务必然失败）
#        USE_CN_APT_MIRROR=1      把 apt 源换成清华镜像（默认不动系统源）
#
# 产物：
#   server/.env                     实际运行配置（权限 600）
#   server/.env.bak.<时间戳>        每次部署前的旧配置备份
#   <DEPLOY_DIR>/.secrets.env       自动生成/复用的密钥（权限 600，务必离线备份）
# ============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="${DEPLOY_DIR:-$(dirname "${SCRIPT_DIR}")}"
SERVER_DIR="${SERVER_DIR:-${DEPLOY_DIR}/server}"
COMPOSE_FILE="${SERVER_DIR}/docker-compose.yml"
SECRET_FILE="${DEPLOY_DIR}/.secrets.env"

STACK_NAME="${STACK_NAME:-mytool-server}"
API_PORT="${API_PORT:-3000}"
MYSQL_HOST_PORT="${MYSQL_HOST_PORT:-13306}"
REDIS_HOST_PORT="${REDIS_HOST_PORT:-16379}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
TZ_NAME="${TZ_NAME:-Asia/Shanghai}"
TRUST_PROXY="${TRUST_PROXY:-}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-180}"

SKIP_SYSTEM_INIT="${SKIP_SYSTEM_INIT:-0}"
SKIP_DOCKER_INSTALL="${SKIP_DOCKER_INSTALL:-0}"
SKIP_BUILD="${SKIP_BUILD:-0}"
SKIP_MIGRATION="${SKIP_MIGRATION:-0}"
SKIP_SEED="${SKIP_SEED:-0}"
SKIP_VERIFY="${SKIP_VERIFY:-0}"
FORCE="${FORCE:-0}"
ALLOW_PLACEHOLDER_KEYS="${ALLOW_PLACEHOLDER_KEYS:-0}"
USE_CN_APT_MIRROR="${USE_CN_APT_MIRROR:-0}"

DB_PASSWORD="${DB_PASSWORD:-}"
DB_ROOT_PASSWORD="${DB_ROOT_PASSWORD:-}"
APP_SECRET_MASTER_KEY="${APP_SECRET_MASTER_KEY:-}"
AES_SHARED_KEY="${AES_SHARED_KEY:-}"
ADMIN_TOKEN="${ADMIN_TOKEN:-}"
WECHAT_APP_SECRET="${WECHAT_APP_SECRET:-${WX_SECRET:-}}"
DEEPSEEK_API_KEY="${DEEPSEEK_API_KEY:-}"
SILICON_FLOW_API_KEY="${SILICON_FLOW_API_KEY:-}"
BAIDU_ASR_APPID="${BAIDU_ASR_APPID:-}"
BAIDU_ASR_API_KEY="${BAIDU_ASR_API_KEY:-}"
BAIDU_ASR_SECRET_KEY="${BAIDU_ASR_SECRET_KEY:-}"

ABORTED=0

# ---------------------------------------------------------------------------
# 日志与错误处理
# ---------------------------------------------------------------------------
log()  { printf '\033[0;36m[%s]\033[0m %s\n' "$(date '+%H:%M:%S')" "$*"; }
ok()   { printf '\033[0;32m[%s] [ OK ]\033[0m %s\n' "$(date '+%H:%M:%S')" "$*"; }
warn() { printf '\033[0;33m[%s] [WARN]\033[0m %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }
err()  { printf '\033[0;31m[%s] [FAIL]\033[0m %s\n' "$(date '+%H:%M:%S')" "$*" >&2; }

die() {
  ABORTED=1
  err "$*"
  err "部署中止。按上方提示处理后可重跑本脚本（幂等，已有数据卷与 .env 会被复用）。"
  exit 1
}

on_error() {
  local code=$?
  if [[ "${ABORTED}" == "1" ]]; then
    exit "${code}"
  fi
  err "脚本在第 $1 行异常退出（退出码 ${code}）"
  err "排查：docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} ps"
  err "      docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} logs --tail=100"
  exit "${code}"
}
trap 'on_error $LINENO' ERR

compose() { docker compose -f "${COMPOSE_FILE}" --project-name "${STACK_NAME}" "$@"; }

# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------

# 生成十六进制随机串（优先 openssl，缺失时退回 /dev/urandom）
random_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "${bytes}"
  else
    od -An -tx1 -N "${bytes}" /dev/urandom | tr -d ' \n'
  fi
}

# 读取 .env 中某个键的值（去掉引号；不存在返回空）
env_get() {
  local file="$1" key="$2"
  [[ -f "${file}" ]] || return 0
  sed -n "s/^[[:space:]]*${key}=//p" "${file}" | head -n1 \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

# 写入/替换 .env 中的键（保留文件里的注释与其它键）
env_set() {
  local file="$1" key="$2" value="$3" tmp="${1}.tmp.$$"
  [[ "${value}" != *$'\n'* ]] || die "配置项 ${key} 含换行，非法"
  if grep -qE "^[[:space:]]*${key}=" "${file}"; then
    awk -v k="${key}" -v v="${value}" '
      { line = $0; sub(/[[:space:]]*=.*/, "", line); gsub(/^[[:space:]]+|[[:space:]]+$/, "", line) }
      line == k { print k "=" v; next }
      { print }
    ' "${file}" > "${tmp}"
  else
    cp "${file}" "${tmp}"
    printf '%s=%s\n' "${key}" "${value}" >> "${tmp}"
  fi
  mv "${tmp}" "${file}"
}

# 是否为本项目容器已占用的端口（重跑部署时正常，不应报冲突）
port_owned_by_stack() {
  local port="$1"
  docker ps --filter "label=com.docker.compose.project=${STACK_NAME}" \
    --format '{{.Ports}}' 2>/dev/null | grep -qE ":(0\.0\.0\.0|127\.0\.0\.1|\[::\]):${port}->|:${port}->"
}

# 端口占用检查：默认只报错，FORCE=1 才强杀
check_port() {
  local port="$1" usage="$2" pids=""
  if ! command -v ss >/dev/null 2>&1; then
    warn "缺少 ss，跳过端口 ${port} 占用检查"
    return 0
  fi
  if ! ss -lnt 2>/dev/null | awk -v p=":${port}$" '$4 ~ p' | grep -q .; then
    return 0
  fi
  port_owned_by_stack "${port}" && { ok "端口 ${port} 由本项目容器持有，跳过"; return 0; }

  pids="$(ss -lntp 2>/dev/null | awk -v p=":${port}$" '$4 ~ p {print $NF}' \
    | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u | tr '\n' ' ' || true)"

  if [[ "${FORCE}" == "1" ]]; then
    warn "端口 ${port}（${usage}）被占用，FORCE=1：终止进程 ${pids:-未知}"
    for pid in ${pids}; do kill "${pid}" 2>/dev/null || true; done
    sleep 2
    for pid in ${pids}; do kill -9 "${pid}" 2>/dev/null || true; done
    sleep 1
    if ss -lnt 2>/dev/null | awk -v p=":${port}$" '$4 ~ p' | grep -q .; then
      die "端口 ${port}（${usage}）释放失败，请人工处理"
    fi
    ok "端口 ${port} 已释放"
    return 0
  fi

  err "端口 ${port}（${usage}）已被占用，占用进程：${pids:-未知}"
  err "处理：1) 停掉占用进程；2) 换端口，如 API_PORT=3011 bash scripts/deploy.sh"
  err "      3) 若是本项目旧容器：保留 --project-name ${STACK_NAME} 重跑，脚本会复用"
  exit 1
}

# 等待容器健康（compose up -d 不会等 healthcheck）
wait_service_healthy() {
  local service="$1" label="$2" deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  local cid="" status=""
  log "等待 ${label}（${service}）健康检查，最多 ${HEALTH_TIMEOUT_SECONDS}s"
  while (( SECONDS < deadline )); do
    cid="$(compose ps -q "${service}" 2>/dev/null | head -n1 || true)"
    if [[ -n "${cid}" ]]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
        "${cid}" 2>/dev/null || echo unknown)"
      case "${status}" in
        healthy) ok "${label} 就绪"; return 0 ;;
        unhealthy|exited|dead)
          compose logs --tail=40 "${service}" || true
          die "${label} 状态异常：${status}"
          ;;
      esac
    fi
    sleep 3
  done
  compose logs --tail=40 "${service}" || true
  die "${label} 健康检查超时（${HEALTH_TIMEOUT_SECONDS}s）"
}

# 等待 HTTP 健康检查通过
wait_http_health() {
  local url="http://127.0.0.1:${API_PORT}/api/v1/health"
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS)) body=""
  log "等待健康检查通过：${url}"
  while (( SECONDS < deadline )); do
    body="$(curl -fsS --max-time 5 "${url}" 2>/dev/null || true)"
    if [[ "${body}" == *'"status":"ok"'* ]]; then
      ok "健康检查通过：${body}"
      return 0
    fi
    sleep 3
  done
  compose logs --tail=80 api || true
  die "健康检查超时，最近响应：${body:-无}"
}

# ---------------------------------------------------------------------------
# 步骤 1：系统初始化（可选）
# ---------------------------------------------------------------------------
init_system() {
  log "步骤 1/9：系统环境检查"
  if [[ "${SKIP_SYSTEM_INIT}" == "1" ]]; then
    log "跳过（SKIP_SYSTEM_INIT=1）"
    return 0
  fi
  [[ "$(id -u)" -eq 0 ]] || die "需要 root 权限完成系统初始化；已装好依赖可加 SKIP_SYSTEM_INIT=1 跳过"
  command -v apt-get >/dev/null 2>&1 || die "仅支持 Debian/Ubuntu（未找到 apt-get）"

  if [[ "${USE_CN_APT_MIRROR}" == "1" ]]; then
    log "切换 apt 源到清华镜像"
    local f
    for f in /etc/apt/sources.list /etc/apt/sources.list.d/ubuntu.sources; do
      [[ -f "${f}" ]] || continue
      sed -i 's@http://archive.ubuntu.com/@https://mirrors.tuna.tsinghua.edu.cn/@g' "${f}"
      sed -i 's@http://security.ubuntu.com/@https://mirrors.tuna.tsinghua.edu.cn/@g' "${f}"
    done
  fi

  export DEBIAN_FRONTEND=noninteractive
  log "更新 apt 索引并安装基础依赖"
  apt-get update -qq || warn "apt-get update 失败，继续（可能已有缓存）"
  apt-get install -y -qq --no-install-recommends \
    curl ca-certificates gnupg openssl iproute2 >/dev/null 2>&1 \
    || die "基础依赖安装失败，检查网络或 apt 源"
  ok "基础依赖就绪"
}

# ---------------------------------------------------------------------------
# 步骤 2：安装 Docker（可选）
# ---------------------------------------------------------------------------
install_docker() {
  log "步骤 2/9：Docker 环境"
  if [[ "${SKIP_DOCKER_INSTALL}" == "1" ]]; then
    log "跳过安装（SKIP_DOCKER_INSTALL=1）"
  elif command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    ok "已安装：$(docker --version)"
  else
    [[ "$(id -u)" -eq 0 ]] || die "未安装 Docker 且非 root，无法自动安装；请先装 Docker 或加 SKIP_DOCKER_INSTALL=1"
    local distro codename mirror
    distro="$(. /etc/os-release && echo "${ID}")"
    codename="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
    mirror="${DOCKER_MIRROR:-https://mirrors.aliyun.com}"
    log "配置 Docker 源：${mirror}/docker-ce/linux/${distro}"
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "${mirror}/docker-ce/linux/${distro}/gpg" -o /etc/apt/keyrings/docker.asc \
      || die "下载 Docker GPG 公钥失败，可用 DOCKER_MIRROR 指定镜像"
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] ${mirror}/docker-ce/linux/${distro} ${codename} stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -qq || warn "apt-get update 失败，继续尝试安装"
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io \
      docker-buildx-plugin docker-compose-plugin >/dev/null 2>&1 \
      || die "Docker 安装失败，检查 apt 源"
  fi
  command -v docker >/dev/null 2>&1 || die "docker 命令不可用"
  docker compose version >/dev/null 2>&1 || die "docker compose 插件不可用（需要 v2）"
  docker info >/dev/null 2>&1 || die "Docker 服务未运行：systemctl enable --now docker"
  ok "Docker 就绪"
}

# ---------------------------------------------------------------------------
# 步骤 3：配置解析与 .env 生成
# ---------------------------------------------------------------------------
check_source() {
  [[ -d "${SERVER_DIR}" ]] || die "未找到后端目录 ${SERVER_DIR}（可用 DEPLOY_DIR 指定仓库根目录）"
  local f
  for f in Dockerfile docker-compose.yml package.json .env.example; do
    [[ -f "${SERVER_DIR}/${f}" ]] || die "${SERVER_DIR} 缺少 ${f}"
  done
}

# 解析单个密钥：env > secrets > .env > 生成（generators 类型才生成）
resolve_secret() {
  local key="$1" current="" saved="" from_env=""
  from_env="$(eval "printf '%s' \"\${${key}:-}\"")"
  saved="$(env_get "${SECRET_FILE}" "${key}")"
  current="$(env_get "${SERVER_DIR}/.env" "${key}")"
  if [[ -n "${from_env}" ]]; then RESOLVED="${from_env}"; return 0; fi
  if [[ -n "${saved}" ]]; then RESOLVED="${saved}"; return 0; fi
  RESOLVED="${current}"
}

# 判断是否是模板占位值
is_placeholder() {
  case "$1" in
    ''|change_me*|*change-me*|000000*|your_*|placeholder*) return 0 ;;
    *) return 1 ;;
  esac
}

mysql_volume_exists() {
  docker volume inspect "${STACK_NAME}_mysql-data" >/dev/null 2>&1
}

prepare_env() {
  log "步骤 3/9：生成运行配置 ${SERVER_DIR}/.env"
  local env_file="${SERVER_DIR}/.env"
  local example="${SERVER_DIR}/.env.example"
  local had_volume="0"
  mysql_volume_exists && had_volume="1"

  if [[ ! -f "${env_file}" && "${had_volume}" == "1" ]]; then
    die "检测到已有数据卷 ${STACK_NAME}_mysql-data 但没有 ${env_file}：数据库密码未知，无法安全重部署。请恢复 .env 与 .secrets.env，或确认后删除数据卷（会丢数据）"
  fi

  if [[ -f "${env_file}" ]]; then
    cp "${env_file}" "${env_file}.bak.$(date '+%Y%m%d%H%M%S')"
    log "已备份旧配置：${env_file}.bak.*"
    cp "${env_file}" "${env_file}.tmp"
  else
    cp "${example}" "${env_file}.tmp"
    log "以 .env.example 为模板生成新配置"
  fi

  local tmp="${env_file}.tmp"

  # --- 密钥解析 ---
  resolve_secret DB_PASSWORD; local db_pw="${RESOLVED}"
  resolve_secret DB_ROOT_PASSWORD; local db_root_pw="${RESOLVED}"
  resolve_secret APP_SECRET_MASTER_KEY; local master_key="${RESOLVED}"
  resolve_secret ADMIN_TOKEN; local admin_token="${RESOLVED}"
  resolve_secret AES_SHARED_KEY; local aes_key="${RESOLVED}"
  resolve_secret WECHAT_APP_SECRET; local wx_secret="${RESOLVED}"

  if [[ "${had_volume}" == "1" ]]; then
    # 数据卷已初始化：密码必须沿用，改密码会导致 Access denied（见部署手册 §7.3）
    [[ -n "${db_pw}" ]] || die "已有数据卷但 DB_PASSWORD 为空，无法继续"
    [[ -n "${db_root_pw}" ]] || die "已有数据卷但 DB_ROOT_PASSWORD 为空，无法继续"
    is_placeholder "${db_pw}" && warn "DB_PASSWORD 仍是示例值，生产必须更换（更换需改库内密码，见 deployment.md §7.3）"
  else
    is_placeholder "${db_pw}" && { db_pw="$(random_hex 24)"; log "生成 DB_PASSWORD"; }
    is_placeholder "${db_root_pw}" && { db_root_pw="$(random_hex 24)"; log "生成 DB_ROOT_PASSWORD"; }
  fi
  [[ -n "${db_pw}" ]] || { db_pw="$(random_hex 24)"; log "生成 DB_PASSWORD"; }
  [[ -n "${db_root_pw}" ]] || { db_root_pw="$(random_hex 24)"; log "生成 DB_ROOT_PASSWORD"; }

  if [[ -z "${master_key}" || ( "${had_volume}" != "1" && "$(is_placeholder "${master_key}" && echo 1)" == "1" ) ]]; then
    master_key="$(random_hex 32)"
    log "生成 APP_SECRET_MASTER_KEY"
  fi
  if [[ -z "${admin_token}" || ("${had_volume}" != "1" && "$(is_placeholder "${admin_token}" && echo 1)" == "1") ]]; then
    admin_token="$(random_hex 24)"
    log "生成 ADMIN_TOKEN"
  fi

  # AES_SHARED_KEY 是客户端硬编码的，绝不能随机生成：缺失则取 .env.example（与小程序一致）
  if [[ -z "${aes_key}" ]]; then
    aes_key="$(env_get "${example}" AES_SHARED_KEY)"
    log "AES_SHARED_KEY 取自 .env.example（与小程序端内置 key 一致）"
  fi
  [[ -n "${aes_key}" ]] || die "AES_SHARED_KEY 为空：必须与 packages/saygoodlight/utils/crypto.js 内置 key 一致"

  # --- 第三方 key：缺就报错（不能凭空生成），仅允许显式占位 ---
  local missing=() k v
  for k in DEEPSEEK_API_KEY SILICON_FLOW_API_KEY BAIDU_ASR_APPID BAIDU_ASR_API_KEY BAIDU_ASR_SECRET_KEY WECHAT_APP_SECRET; do
    v="$(eval "printf '%s' \"\${${k}:-}\"")"
    [[ -n "${v}" ]] || v="$(env_get "${env_file}" "${k}")"
    if [[ -z "${v}" ]]; then
      if [[ "${ALLOW_PLACEHOLDER_KEYS}" == "1" ]]; then
        v="placeholder_${k,,}"
        warn "${k} 缺失，已写占位值（ALLOW_PLACEHOLDER_KEYS=1）：相关功能运行时必然失败"
      else
        missing+=("${k}")
      fi
    fi
    printf -v "RES_${k}" '%s' "${v}"
  done
  if (( ${#missing[@]} > 0 )); then
    err "缺少必需配置：${missing[*]}"
    err "这些是运行时真实调用第三方所需的 key，无法自动生成。"
    err "请在命令前带上，或先写入 ${env_file}："
    err "  DEEPSEEK_API_KEY=xxx SILICON_FLOW_API_KEY=xxx \\"
    err "  BAIDU_ASR_APPID=xxx BAIDU_ASR_API_KEY=xxx BAIDU_ASR_SECRET_KEY=xxx \\"
    err "  WECHAT_APP_SECRET=xxx bash scripts/deploy.sh"
    err "内网联调可加 ALLOW_PLACEHOLDER_KEYS=1（业务会失败，仅用于验证部署链路）。"
    die "配置不完整，未做任何变更"
  fi

  # --- 写入 ---
  local trust="${TRUST_PROXY}"
  if [[ -z "${trust}" ]]; then trust="$(env_get "${env_file}" TRUST_PROXY)"; fi
  case "${trust}" in 1|true|yes) trust="true" ;; *) trust="false" ;; esac

  env_set "${tmp}" NODE_ENV "production"
  env_set "${tmp}" PORT "3000"
  env_set "${tmp}" API_PORT "${API_PORT}"
  env_set "${tmp}" MYSQL_HOST_PORT "${MYSQL_HOST_PORT}"
  env_set "${tmp}" REDIS_HOST_PORT "${REDIS_HOST_PORT}"
  env_set "${tmp}" TZ "${TZ_NAME}"
  env_set "${tmp}" TRUST_PROXY "${trust}"
  env_set "${tmp}" DB_USER "$(v="$(env_get "${env_file}" DB_USER)"; echo "${v:-mytool}")"
  env_set "${tmp}" DB_PASSWORD "${db_pw}"
  env_set "${tmp}" DB_ROOT_PASSWORD "${db_root_pw}"
  env_set "${tmp}" DB_NAME "$(v="$(env_get "${env_file}" DB_NAME)"; echo "${v:-mytool}")"
  env_set "${tmp}" APP_SECRET_MASTER_KEY "${master_key}"
  env_set "${tmp}" AES_SHARED_KEY "${aes_key}"
  env_set "${tmp}" ADMIN_TOKEN "${admin_token}"
  for k in DEEPSEEK_API_KEY SILICON_FLOW_API_KEY BAIDU_ASR_APPID BAIDU_ASR_API_KEY BAIDU_ASR_SECRET_KEY WECHAT_APP_SECRET; do
    v="$(eval "printf '%s' \"\${RES_${k}:-}\"")"
    env_set "${tmp}" "${k}" "${v}"
  done
  mv "${tmp}" "${env_file}"
  chmod 600 "${env_file}"

  # --- 密钥持久化：重部署复用，避免密码与数据卷不匹配 ---
  umask 077
  {
    printf '# 由 scripts/deploy.sh 维护，重部署时复用；请离线备份，切勿提交版本库\n'
    printf 'DB_PASSWORD=%s\n' "${db_pw}"
    printf 'DB_ROOT_PASSWORD=%s\n' "${db_root_pw}"
    printf 'APP_SECRET_MASTER_KEY=%s\n' "${master_key}"
    printf 'ADMIN_TOKEN=%s\n' "${admin_token}"
  } > "${SECRET_FILE}"
  chmod 600 "${SECRET_FILE}"
  umask 022
  ok "配置就绪（密钥已持久化到 ${SECRET_FILE}）"
}

# 配置自检：格式错了就在构建前失败（后端启动也会校验，这里提前且信息更直观）
validate_config() {
  log "步骤 4/9：配置自检"
  local env_file="${SERVER_DIR}/.env"
  local aes example_aes admin wx
  aes="$(env_get "${env_file}" AES_SHARED_KEY)"
  admin="$(env_get "${env_file}" ADMIN_TOKEN)"
  wx="$(env_get "${env_file}" WECHAT_APP_SECRET)"
  example_aes="$(env_get "${SERVER_DIR}/.env.example" AES_SHARED_KEY)"

  [[ "${aes}" =~ ^[0-9a-fA-F]{64}$ ]] || die "AES_SHARED_KEY 必须是 64 位 hex（当前 ${#aes} 位）"
  [[ "$(env_get "${env_file}" APP_SECRET_MASTER_KEY)" =~ ^[0-9a-fA-F]{64}$ ]] || die "APP_SECRET_MASTER_KEY 必须是 64 位 hex"
  (( ${#admin} >= 16 )) || die "ADMIN_TOKEN 至少 16 位（当前 ${#admin}）"
  [[ -n "${wx}" ]] || die "WECHAT_APP_SECRET 不能为空"
  [[ -n "$(env_get "${env_file}" DB_PASSWORD)" ]] || die "DB_PASSWORD 不能为空"
  [[ -n "$(env_get "${env_file}" REDIS_URL)" ]] || die "REDIS_URL 不能为空"

  if [[ -n "${example_aes}" && "${aes}" != "${example_aes}" ]]; then
    warn "AES_SHARED_KEY 与 .env.example 中的客户端 key 不一致：客户端必须同步换 key，否则解不开下发的密钥"
  fi
  ok "配置自检通过"
}

# ---------------------------------------------------------------------------
# 步骤 5：端口检查
# ---------------------------------------------------------------------------
check_ports() {
  log "步骤 5/9：端口占用检查（${API_PORT} / ${MYSQL_HOST_PORT} / ${REDIS_HOST_PORT}）"
  check_port "${API_PORT}" "API"
  check_port "${MYSQL_HOST_PORT}" "MySQL(宿主回环)"
  check_port "${REDIS_HOST_PORT}" "Redis(宿主回环)"
  ok "端口检查通过"
}

# ---------------------------------------------------------------------------
# 步骤 6：构建镜像
# ---------------------------------------------------------------------------
build_image() {
  if [[ "${SKIP_BUILD}" == "1" ]]; then
    log "步骤 6/9：跳过构建（SKIP_BUILD=1）"
    return 0
  fi
  log "步骤 6/9：构建镜像（npm 源 ${NPM_REGISTRY}）"
  compose build --build-arg "NPM_REGISTRY=${NPM_REGISTRY}" api \
    || die "镜像构建失败：若为网络超时，换源重试 NPM_REGISTRY=https://registry.npmmirror.com bash scripts/deploy.sh"
  ok "镜像构建完成"
}

# ---------------------------------------------------------------------------
# 步骤 7：拉起 MySQL / Redis 并迁移
# ---------------------------------------------------------------------------
start_dependencies() {
  log "步骤 7/9：启动 MySQL 与 Redis"
  compose config -q || die "compose 文件校验失败：${COMPOSE_FILE}"
  compose up -d --wait mysql redis || die "MySQL/Redis 启动失败"
  wait_service_healthy mysql "MySQL"
  wait_service_healthy redis "Redis"
}

run_migrations() {
  if [[ "${SKIP_MIGRATION}" == "1" ]]; then
    warn "跳过数据库迁移（SKIP_MIGRATION=1）"
    return 0
  fi
  log "执行数据库迁移（一次性容器，幂等）"
  compose run --rm --no-deps -T api node dist/scripts/migration.js run \
    || die "数据库迁移失败：常见原因为 MySQL 未就绪或迁移中断，处理后可重跑（幂等）"
  ok "迁移完成"
}

run_seeds() {
  if [[ "${SKIP_SEED}" == "1" ]]; then
    log "跳过种子数据（SKIP_SEED=1）"
    return 0
  fi
  log "写入种子数据（幂等：已存在的键跳过，不覆盖管理端修改）"
  compose run --rm --no-deps -T api node dist/scripts/seed.js \
    || die "种子写入失败：检查 WECHAT_APP_SECRET 与 APP_SECRET_MASTER_KEY 是否正确"
  ok "种子数据就绪"
}

# ---------------------------------------------------------------------------
# 步骤 8：启动 API 并验收
# ---------------------------------------------------------------------------
start_api() {
  log "步骤 8/9：启动 API"
  compose up -d --wait api || die "API 启动失败"
  wait_service_healthy api "API"
  wait_http_health
}

# 取 appId：验收用，来源是数据库里的 mini_apps
fetch_app_id() {
  compose exec -T mysql sh -c \
    'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "select app_id from $MYSQL_DATABASE.mini_apps limit 1" 2>/dev/null' \
    | tr -d '\r\n '
}

verify_deploy() {
  if [[ "${SKIP_VERIFY}" == "1" ]]; then
    log "跳过接口验收（SKIP_VERIFY=1）"
    return 0
  fi
  log "步骤 9/9：接口验收"
  local appid code admin_token
  appid="$(fetch_app_id)"
  [[ -n "${appid}" ]] || die "未取到 appId：确认迁移与种子都成功"

  code="$(curl -fsS -H "X-App-Id: ${appid}" \
    "http://127.0.0.1:${API_PORT}/api/v1/config?key=default_daily_quota" 2>/dev/null || true)"
  [[ "${code}" == *'"code":0'* ]] || die "配置接口验收失败：${code:-无响应}"

  code="$(curl -s -o /dev/null -w '%{http_code}' -H "X-App-Id: ${appid}" \
    "http://127.0.0.1:${API_PORT}/api/v1/users/me" 2>/dev/null || true)"
  [[ "${code}" == "401" ]] || die "鉴权验收失败：未登录访问 /users/me 期望 401，实际 ${code}"

  admin_token="$(env_get "${SERVER_DIR}/.env" ADMIN_TOKEN)"
  code="$(curl -fsS -H "X-Admin-Token: ${admin_token}" \
    "http://127.0.0.1:${API_PORT}/api/v1/admin/stats?appId=${appid}" 2>/dev/null || true)"
  [[ "${code}" == *'"code":0'* ]] || die "管理端鉴权验收失败：${code:-无响应}"

  ok "验收通过：health ok / config code:0 / 未登录 401 / 管理端 code:0"
}

# ---------------------------------------------------------------------------
# 部署摘要
# ---------------------------------------------------------------------------
print_summary() {
  cat <<EOF

------------------------------------------------------------
部署成功（saygoodlight 自有后端）

健康检查 : curl http://127.0.0.1:${API_PORT}/api/v1/health
接口前缀 : http://<服务器IP>:${API_PORT}/api/v1
容器项目 : ${STACK_NAME}

常用运维命令：
  状态： docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} ps
  日志： docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} logs -f --tail=200 api
  重启： docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} restart api
  备份： cd ${SERVER_DIR} && ./scripts/backup-db.sh

必须知晓：
  1. ${SECRET_FILE} 与 ${SERVER_DIR}/.env 含数据库密码与密钥，请离线备份；重部署会复用，
     不要手工改 DB_PASSWORD（数据卷已初始化，改密码会 Access denied，见 docs/deployment.md §7.3）。
  2. MySQL/Redis 只绑回环（${MYSQL_HOST_PORT}/${REDIS_HOST_PORT}），不要对公网开放。
  3. 正式对外需在 Nginx/Caddy 后：上层配好反代后，用 TRUST_PROXY=1 重跑本脚本，
     否则 IP 限流会把所有用户当成同一个来源。
------------------------------------------------------------
EOF
}

# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
main() {
  echo "============================================================"
  echo " saygoodlight 自有后端 · 一键部署"
  echo " 仓库目录 : ${DEPLOY_DIR}"
  echo " 后端目录 : ${SERVER_DIR}"
  echo " 项目名   : ${STACK_NAME}"
  echo " API 端口 : ${API_PORT}"
  echo "============================================================"

  check_source
  init_system
  install_docker
  prepare_env
  validate_config
  check_ports
  build_image
  start_dependencies
  run_migrations
  run_seeds
  start_api
  verify_deploy
  print_summary
}

main "$@"
