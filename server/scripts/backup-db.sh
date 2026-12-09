#!/usr/bin/env bash
# MySQL 逻辑备份：走 docker compose 的 mysql 容器，mysqldump + gzip。
#
# 用法：
#   ./scripts/backup-db.sh
#   BACKUP_DIR=/data/backup RETENTION_DAYS=7 ./scripts/backup-db.sh
#
# 退出码：0 成功；非 0 失败（失败原因写 stderr，并清理半成品文件）。

set -Eeuo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SERVER_DIR=$(dirname "$SCRIPT_DIR")
BACKUP_DIR=${BACKUP_DIR:-/opt/backup/mytool}
RETENTION_DAYS=${RETENTION_DAYS:-14}
COMPOSE_SERVICE=${COMPOSE_SERVICE:-mysql}

log() {
  printf '%s [backup-db] %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" >&2
}

fail() {
  log "ERROR: $*"
  exit 1
}

cleanup_on_error() {
  local code=$?
  if [ "$code" -ne 0 ] && [ -n "${tmp_file:-}" ] && [ -f "$tmp_file" ]; then
    rm -f -- "$tmp_file"
    log "已清理半成品文件：$tmp_file"
  fi
  exit "$code"
}

trap cleanup_on_error EXIT

cd "$SERVER_DIR" || fail "无法进入目录 $SERVER_DIR"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
[ -f .env ] || fail "缺少 .env（$SERVER_DIR/.env）"
docker compose ps --status running --services | grep -qx "$COMPOSE_SERVICE" ||
  fail "容器 $COMPOSE_SERVICE 未运行，先执行 docker compose up -d $COMPOSE_SERVICE --wait"

mkdir -p "$BACKUP_DIR" || fail "无法创建备份目录 $BACKUP_DIR"

stamp=$(date '+%Y-%m-%d-%H%M')
out_file="$BACKUP_DIR/mytool-${stamp}.sql.gz"
tmp_file="${out_file}.part"

log "开始备份：$out_file"
# 容器内变量（MYSQL_ROOT_PASSWORD / MYSQL_DATABASE）由 compose 注入，脚本侧不含任何密码
docker compose exec -T "$COMPOSE_SERVICE" sh -c \
  'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers "$MYSQL_DATABASE"' \
  | gzip >"$tmp_file" || fail "mysqldump 或 gzip 失败"

[ -s "$tmp_file" ] || fail "备份文件为空：$tmp_file"
gzip -t "$tmp_file" || fail "备份文件校验失败（gzip -t）：$tmp_file"

mv -f -- "$tmp_file" "$out_file" || fail "无法重命名备份文件到 $out_file"
tmp_file=""

size=$(du -h "$out_file" | cut -f1)
log "备份完成：$out_file（${size}）"

# 清理超过保留期的备份；只匹配本脚本的命名规则，避免误删运维手工放的其它文件
if [ -d "$BACKUP_DIR" ]; then
  deleted=$(find "$BACKUP_DIR" -maxdepth 1 -name 'mytool-*.sql.gz' -type f -mtime "+${RETENTION_DAYS}" -print -delete | wc -l)
  log "清理过期备份：${deleted} 个（保留 ${RETENTION_DAYS} 天）"
fi
