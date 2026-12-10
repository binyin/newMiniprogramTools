#!/usr/bin/env bash
# ============================================================================
# cd-release.sh —— 生产发布（GitHub Actions 与服务器手工兜底共用）
# ============================================================================
# 与 scripts/deploy.sh 的分工：
#   deploy.sh     首次安装/重装：可生成 .env、装 Docker、建库、种子、全量验收
#   cd-release.sh 日常发布：同步代码 → 备份 → 构建 → 迁移 → 重启 → 验收 → 失败回滚
#                 绝不改写 server/.env，绝不删除数据卷
#
# 输入（全部环境变量，均有默认值）：
#   DEPLOY_DIR     仓库根目录（ssh "bash -s" 执行时必填） 默认：脚本上一级
#   SERVER_DIR     后端目录                               默认：${DEPLOY_DIR}/server
#   STACK_NAME     compose 项目名（须与 docker-compose.yml 的 name 一致）
#                                                         默认：mytool-server
#   DEPLOY_BRANCH  跟踪分支（未传 TARGET_SHA 时生效）      默认：main
#   TARGET_SHA     要部署的提交（40 位 SHA，可选）
#   NPM_REGISTRY   构建期 npm 源                          默认：https://registry.npmmirror.com
#   HEALTH_TIMEOUT_SECONDS  健康检查超时（秒）             默认：180
#   SKIP_BACKUP / SKIP_MIGRATION / SKIP_SEED / SKIP_VERIFY 置 1 跳过对应步骤
#   BACKUP_DIR     数据库备份目录                          默认：/opt/backup/mytool（不可写回退 $DEPLOY_DIR/backups）
#   FORCE_RESET=1  丢弃服务器仓库中的本地修改（默认拒绝发布）
#   KEEP_ROLLBACK_TAGS  保留的回滚镜像个数                 默认：5
#   LOCK_FILE / LOG_FILE  锁与日志位置（LOG_FILE=none 关闭文件日志）
#
# 退出码：0 发布成功；非 0 失败（失败已尝试自动回滚，原因见日志）。
# ============================================================================

set -Eeuo pipefail
umask 022

# ---------------------------------------------------------------------------
# 路径与参数
# ---------------------------------------------------------------------------
if [[ -n "${DEPLOY_DIR:-}" ]]; then
  [[ -d "${DEPLOY_DIR}" ]] || { printf '目录不存在：DEPLOY_DIR=%s\n' "${DEPLOY_DIR}" >&2; exit 2; }
  REPO_DIR="$(cd "${DEPLOY_DIR}" && pwd)"
elif [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
else
  printf '缺少 DEPLOY_DIR：通过 ssh "bash -s" 执行时必须显式传入仓库目录\n' >&2
  exit 2
fi

SERVER_DIR="${SERVER_DIR:-${REPO_DIR}/server}"
COMPOSE_FILE="${SERVER_DIR}/docker-compose.yml"
ENV_FILE="${SERVER_DIR}/.env"
STACK_NAME="${STACK_NAME:-mytool-server}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
TARGET_SHA="${TARGET_SHA:-}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-180}"
SKIP_BACKUP="${SKIP_BACKUP:-0}"
SKIP_MIGRATION="${SKIP_MIGRATION:-0}"
SKIP_SEED="${SKIP_SEED:-0}"
SKIP_VERIFY="${SKIP_VERIFY:-0}"
BACKUP_DIR="${BACKUP_DIR:-}"
FORCE_RESET="${FORCE_RESET:-0}"
KEEP_ROLLBACK_TAGS="${KEEP_ROLLBACK_TAGS:-5}"
LOCK_FILE="${LOCK_FILE:-/var/lock/mytool-cd.lock}"
LOG_FILE="${LOG_FILE:-/var/log/mytool-cd.log}"

DEPLOY_SHA=""
API_IMAGE=""
API_PORT=""
ROLLBACK_TAG=""
ROLLBACK_ARMED=0

# ---------------------------------------------------------------------------
# 日志
# ---------------------------------------------------------------------------
log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [ OK ] %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
err()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; }

die() {
  err "$*"
  exit 1
}

on_err() {
  err "命令失败：${BASH_COMMAND}"
}

on_exit() {
  local code=$?
  trap - ERR EXIT
  if (( code != 0 )) && (( ROLLBACK_ARMED == 1 )); then
    rollback_to_previous
  fi
  exit "${code}"
}

setup_logging() {
  local target="${LOG_FILE}" size=0
  if [[ "${target}" == "none" ]]; then
    return 0
  fi
  if ! ( : >> "${target}" ) 2>/dev/null; then
    target="/tmp/mytool-cd.log"
    ( : >> "${target}" ) 2>/dev/null || { warn "无法写日志文件，仅输出到终端"; return 0; }
  fi
  size="$(stat -c '%s' "${target}" 2>/dev/null || echo 0)"
  if (( size > 20 * 1024 * 1024 )); then
    mv -f "${target}" "${target}.1" 2>/dev/null || true
  fi
  exec > >(tee -a "${target}") 2>&1
  log "日志同时写入 ${target}"
}

acquire_lock() {
  command -v flock >/dev/null 2>&1 || { warn "缺少 flock，跳过并发发布锁"; return 0; }
  local dir
  dir="$(dirname "${LOCK_FILE}")"
  if [[ ! -d "${dir}" || ! -w "${dir}" ]]; then
    LOCK_FILE="/tmp/mytool-cd.lock"
  fi
  exec 9>"${LOCK_FILE}"
  flock -n 9 || die "另一个发布进程正在运行（锁文件 ${LOCK_FILE}），本次不执行"
  ok "已获取发布锁 ${LOCK_FILE}"
}

# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------
compose() { docker compose -f "${COMPOSE_FILE}" --project-name "${STACK_NAME}" "$@"; }

env_get() {
  local file="$1" key="$2"
  [[ -f "${file}" ]] || return 0
  sed -n "s/^[[:space:]]*${key}=//p" "${file}" | head -n1 | tr -d '\r' \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

container_running() {
  local cid
  cid="$(compose ps -q "$1" 2>/dev/null | head -n1 || true)"
  [[ -n "${cid}" ]] || return 1
  [[ "$(docker inspect -f '{{.State.Running}}' "${cid}" 2>/dev/null || echo false)" == "true" ]]
}

# ---------------------------------------------------------------------------
# 步骤 1：前置检查
# ---------------------------------------------------------------------------
preflight() {
  log "步骤 1/9：前置检查"
  [[ -f "${COMPOSE_FILE}" ]] || die "缺少 ${COMPOSE_FILE}：首次部署请按 server/docs/deployment.md STEP 1~10 完成"
  [[ -f "${ENV_FILE}" ]] || die "缺少 ${ENV_FILE}：首次部署请按 server/docs/deployment.md STEP 1~10 完成，本脚本不生成配置"
  [[ -f "${SERVER_DIR}/Dockerfile" ]] || die "缺少 ${SERVER_DIR}/Dockerfile"
  git -C "${REPO_DIR}" rev-parse --git-dir >/dev/null 2>&1 \
    || die "${REPO_DIR} 不是 git 仓库（或 Git 报 dubious ownership），无法自动同步代码"

  command -v docker >/dev/null 2>&1 || die "未找到 docker 命令"
  docker compose version >/dev/null 2>&1 || die "docker compose 插件不可用（需要 v2）"
  docker info >/dev/null 2>&1 || die "Docker 未运行：systemctl start docker"
  command -v git >/dev/null 2>&1 || die "未找到 git 命令"
  command -v curl >/dev/null 2>&1 || die "未找到 curl 命令"

  API_PORT="$(env_get "${ENV_FILE}" API_PORT)"
  API_PORT="${API_PORT:-3000}"

  local mode
  mode="$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || echo unknown)"
  if [[ "${mode}" != "600" ]]; then
    warn "${ENV_FILE} 权限为 ${mode}，建议 chmod 600（含数据库密码与第三方 key）"
  fi
  ok "前置检查通过（API_PORT=${API_PORT}）"
}

# ---------------------------------------------------------------------------
# 步骤 2：同步代码
# ---------------------------------------------------------------------------
sync_code() {
  log "步骤 2/9：同步代码（${TARGET_SHA:-origin/${DEPLOY_BRANCH}}）"
  local dirty target
  dirty="$(git -C "${REPO_DIR}" status --porcelain --untracked-files=no 2>/dev/null || true)"
  if [[ -n "${dirty}" ]]; then
    if [[ "${FORCE_RESET}" != "1" ]]; then
      printf '%s\n' "${dirty}" >&2
      die "服务器仓库存在未提交的本地修改，已停止发布。确认可丢弃后加 FORCE_RESET=1 重跑"
    fi
    warn "FORCE_RESET=1：将丢弃上列本地修改"
  fi

  git -C "${REPO_DIR}" fetch --prune origin \
    || die "git fetch 失败：检查服务器能否访问 GitHub（或部署密钥是否失效）"

  if [[ -n "${TARGET_SHA}" ]]; then
    target="${TARGET_SHA}"
  else
    target="origin/${DEPLOY_BRANCH}"
  fi
  if ! git -C "${REPO_DIR}" rev-parse --verify --quiet "${target}^{commit}" >/dev/null; then
    # 目标可能是未落在分支上的提交（如 PR 的 head），单独取一次
    git -C "${REPO_DIR}" fetch --prune origin "${TARGET_SHA}" >/dev/null 2>&1 || true
  fi
  git -C "${REPO_DIR}" rev-parse --verify --quiet "${target}^{commit}" >/dev/null \
    || die "目标提交不存在：${target}"
  git -C "${REPO_DIR}" reset --hard "${target}" || die "切换代码失败：${target}"

  DEPLOY_SHA="$(git -C "${REPO_DIR}" rev-parse HEAD)"
  log "已切换到：$(git -C "${REPO_DIR}" log -1 --format='%h %s')"
  ok "代码就绪 ${DEPLOY_SHA}"
}

# ---------------------------------------------------------------------------
# 步骤 3：依赖服务与数据库备份
# ---------------------------------------------------------------------------
ensure_dependencies() {
  log "步骤 3/9：确认 MySQL / Redis 运行"
  compose up -d --wait mysql redis || die "MySQL/Redis 启动失败"
  ok "依赖服务就绪"
}

backup_database() {
  log "步骤 4/9：备份数据库"
  if [[ "${SKIP_BACKUP}" == "1" ]]; then
    warn "SKIP_BACKUP=1：跳过数据库备份"
    return 0
  fi
  [[ -x "${SERVER_DIR}/scripts/backup-db.sh" ]] || die "缺少可执行的 ${SERVER_DIR}/scripts/backup-db.sh"

  local dir="${BACKUP_DIR}"
  if [[ -z "${dir}" ]]; then
    if mkdir -p /opt/backup/mytool 2>/dev/null && [[ -w /opt/backup/mytool ]]; then
      dir=/opt/backup/mytool
    else
      dir="${REPO_DIR}/backups"
      warn "/opt/backup 不可写，备份改存 ${dir}（可用 BACKUP_DIR 覆盖）"
    fi
  fi
  mkdir -p "${dir}" || die "无法创建备份目录 ${dir}"

  ( cd "${SERVER_DIR}" && BACKUP_DIR="${dir}" ./scripts/backup-db.sh ) \
    || die "数据库备份失败，已停止发布（确认风险后可加 SKIP_BACKUP=1）"
  ok "数据库备份完成：${dir}"
}

# ---------------------------------------------------------------------------
# 步骤 4：保存回滚镜像
# ---------------------------------------------------------------------------
prune_rollback_tags() {
  local repo="$1" keep="${KEEP_ROLLBACK_TAGS}" stale tag
  [[ "${keep}" =~ ^[0-9]+$ ]] || keep=5
  stale="$(docker images --filter "reference=${repo}:rollback-*" \
    --format '{{.Repository}}:{{.Tag}} {{.CreatedAt}}' 2>/dev/null \
    | sort -k2,3 -r | tail -n +$((keep + 1)) | awk '{print $1}' || true)"
  for tag in ${stale}; do
    docker rmi "${tag}" >/dev/null 2>&1 || true
  done
}

tag_rollback_image() {
  log "步骤 5/9：保存回滚镜像"
  API_IMAGE="$(compose config --images api 2>/dev/null | head -n1 || true)"
  API_IMAGE="${API_IMAGE:-mytool-server:latest}"

  local cid image_id repo
  cid="$(compose ps -q api 2>/dev/null | head -n1 || true)"
  if [[ -z "${cid}" ]]; then
    warn "当前没有运行中的 api 容器，视为首次发布，无可回滚镜像"
    return 0
  fi
  image_id="$(docker inspect -f '{{.Image}}' "${cid}" 2>/dev/null || true)"
  [[ -n "${image_id}" ]] || { warn "读取当前镜像失败，跳过回滚镜像"; return 0; }

  repo="${API_IMAGE%:*}"
  if [[ "${repo}" == "${API_IMAGE}" ]]; then
    repo="${API_IMAGE}"
  fi
  ROLLBACK_TAG="${repo}:rollback-$(date '+%Y%m%d-%H%M%S')"
  docker tag "${image_id}" "${ROLLBACK_TAG}" || die "保存回滚镜像失败"
  ROLLBACK_ARMED=1
  prune_rollback_tags "${repo}"
  ok "回滚镜像：${ROLLBACK_TAG}"
}

# ---------------------------------------------------------------------------
# 步骤 5：构建 / 迁移 / 种子
# ---------------------------------------------------------------------------
build_image() {
  log "步骤 6/9：构建镜像（npm 源 ${NPM_REGISTRY}）"
  compose build --build-arg "NPM_REGISTRY=${NPM_REGISTRY}" api \
    || die "镜像构建失败：若为网络超时，可换 NPM_REGISTRY 后重跑（如 https://registry.npmmirror.com）"
  ok "镜像构建完成"
}

migrate_database() {
  if [[ "${SKIP_MIGRATION}" == "1" ]]; then
    warn "SKIP_MIGRATION=1：跳过数据库迁移"
    return 0
  fi
  log "执行数据库迁移（一次性容器，幂等）"
  compose run --rm --no-deps -T api node dist/scripts/migration.js run \
    || die "数据库迁移失败，将回滚镜像；数据库可能处于部分迁移状态，见 deployment.md §5"
  ok "迁移完成"
}

seed_database() {
  if [[ "${SKIP_SEED}" == "1" ]]; then
    warn "SKIP_SEED=1：跳过种子数据"
    return 0
  fi
  log "写入种子数据（幂等，不覆盖管理端修改）"
  compose run --rm --no-deps -T api node dist/scripts/seed.js \
    || die "种子写入失败：检查 .env 中 WECHAT_APP_SECRET 与 APP_SECRET_MASTER_KEY"
  ok "种子数据就绪"
}

# ---------------------------------------------------------------------------
# 步骤 6：启动与验收
# ---------------------------------------------------------------------------
wait_http_health() {
  local timeout="${1:-${HEALTH_TIMEOUT_SECONDS}}"
  local url="http://127.0.0.1:${API_PORT}/api/v1/health"
  local deadline=$((SECONDS + timeout)) body=""
  while (( SECONDS < deadline )); do
    body="$(curl -fsS --max-time 5 "${url}" 2>/dev/null || true)"
    if [[ "${body}" == *'"status":"ok"'* ]]; then
      ok "健康检查通过：${body}"
      return 0
    fi
    sleep 3
  done
  err "健康检查超时（${timeout}s），最后响应：${body:-无}"
  compose logs --tail=80 api || true
  return 1
}

start_api() {
  log "步骤 7/9：启动 api"
  compose up -d --wait api || die "API 启动失败（容器未达健康状态）"
  wait_http_health || die "API 健康检查未通过"
  ok "api 容器就绪"
}

fetch_app_id() {
  compose exec -T mysql sh -c \
    'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "select app_id from $MYSQL_DATABASE.mini_apps limit 1" 2>/dev/null' \
    | tr -d '\r\n ' || true
}

verify_release() {
  log "步骤 8/9：接口验收"
  if [[ "${SKIP_VERIFY}" == "1" ]]; then
    warn "SKIP_VERIFY=1：跳过接口验收"
    return 0
  fi
  local base="http://127.0.0.1:${API_PORT}/api/v1" appid code token
  appid="$(fetch_app_id)"
  [[ -n "${appid}" ]] || die "未取到 appId：迁移或种子可能失败"

  code="$(curl -fsS --max-time 10 -H "X-App-Id: ${appid}" \
    "${base}/config?key=default_daily_quota" 2>/dev/null || true)"
  [[ "${code}" == *'"code":0'* ]] || die "配置接口验收失败：${code:-无响应}"

  code="$(curl -s --max-time 10 -o /dev/null -w '%{http_code}' \
    -H "X-App-Id: ${appid}" "${base}/users/me" 2>/dev/null || true)"
  [[ "${code}" == "401" ]] || die "鉴权验收失败：未登录访问 /users/me 期望 401，实际 ${code:-无响应}"

  token="$(env_get "${ENV_FILE}" ADMIN_TOKEN)"
  if [[ -n "${token}" ]]; then
    code="$(curl -fsS --max-time 10 -H "X-Admin-Token: ${token}" \
      "${base}/admin/stats?appId=${appid}" 2>/dev/null || true)"
    [[ "${code}" == *'"code":0'* ]] || die "管理端验收失败：${code:-无响应}"
  fi
  ok "验收通过：health / config / 401 / 管理端"
}

write_marker() {
  log "步骤 9/9：写入发布标记"
  if ! {
    printf 'sha=%s\n' "${DEPLOY_SHA}"
    printf 'branch=%s\n' "${DEPLOY_BRANCH}"
    printf 'deployed_at=%s\n' "$(date '+%FT%T%z')"
    printf 'rollback_image=%s\n' "${ROLLBACK_TAG:-none}"
  } > "${REPO_DIR}/.release" 2>/dev/null; then
    warn "无法写入 ${REPO_DIR}/.release（权限不足？），不影响本次发布"
    return 0
  fi
  ok "发布标记：${REPO_DIR}/.release"
}

# ---------------------------------------------------------------------------
# 回滚
# ---------------------------------------------------------------------------
rollback_to_previous() {
  local current_id=""
  if [[ -z "${ROLLBACK_TAG}" ]]; then
    err "没有可用回滚镜像，请按 server/docs/deployment.md §5 手工处理"
    return 0
  fi
  warn "发布失败，回滚到 ${ROLLBACK_TAG}"
  if ! docker tag "${ROLLBACK_TAG}" "${API_IMAGE}"; then
    err "回滚打标签失败，请立即人工介入"
    return 0
  fi
  current_id="$(docker inspect -f '{{.Image}}' \
    "$(compose ps -q api 2>/dev/null | head -n1 || true)" 2>/dev/null || true)"
  if [[ "${current_id}" == "$(docker inspect -f '{{.Id}}' "${ROLLBACK_TAG}" 2>/dev/null || true)" ]]; then
    ok "当前容器已是旧镜像，无需重建"
    return 0
  fi
  if ! compose up -d --force-recreate --no-deps api; then
    err "回滚重建失败，请立即人工介入"
    return 0
  fi
  if wait_http_health 120; then
    ok "回滚完成，服务已恢复"
  else
    err "回滚后健康检查仍未通过，请立即人工介入"
  fi
}

# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
print_summary() {
  cat <<EOF

------------------------------------------------------------
发布成功
  提交     : ${DEPLOY_SHA}
  镜像     : ${API_IMAGE}
  回滚镜像 : ${ROLLBACK_TAG:-无}
  发布标记 : ${REPO_DIR}/.release
  日志     : ${LOG_FILE}

常用命令：
  docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} ps
  docker compose -f ${COMPOSE_FILE} --project-name ${STACK_NAME} logs -f --tail=200 api
------------------------------------------------------------
EOF
}

main() {
  trap 'on_err' ERR
  trap 'on_exit' EXIT

  setup_logging
  log "发布开始：DEPLOY_DIR=${REPO_DIR} STACK_NAME=${STACK_NAME}"

  acquire_lock
  preflight
  sync_code
  ensure_dependencies
  backup_database
  tag_rollback_image
  build_image
  migrate_database
  seed_database
  start_api
  verify_release
  write_marker
  print_summary
}

main "$@"
