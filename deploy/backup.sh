#!/bin/bash
set -euo pipefail
WEBHOOK=$(grep -E '^NOTIFY_WEBHOOK_URL=' /opt/luntan/.env 2>/dev/null | head -1 | cut -d= -f2- || true)

notify() {
  if [ -n "${WEBHOOK:-}" ]; then
    curl -s -m 5 -H 'Content-Type: application/json' \
      -d "{\"msgtype\":\"text\",\"msg_type\":\"text\",\"text\":{\"content\":\"$1\"},\"content\":{\"text\":\"$1\"}}" \
      "$WEBHOOK" >/dev/null 2>&1 || true
  fi
}

mkdir -p /opt/luntan-backups
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="/opt/luntan-backups/luntan-${STAMP}.sql.gz"
TMP="${OUT}.tmp"
if ! docker exec luntan-db pg_dump -U luntan -d luntan --no-owner --no-privileges | gzip > "$TMP"; then
  rm -f "$TMP"
  notify "[luntan] 备份失败：pg_dump 出错 $(date '+%F %T')"
  echo "[$(date '+%F %T')] pg_dump failed" >&2
  exit 1
fi
if [ "$(stat -c%s "$TMP")" -lt 200 ]; then
  rm -f "$TMP"
  notify "[luntan] 备份失败：dump 文件过小 $(date '+%F %T')"
  echo "[$(date '+%F %T')] dump too small, abort" >&2
  exit 1
fi
mv "$TMP" "$OUT"
ls -1t /opt/luntan-backups/luntan-*.sql.gz 2>/dev/null | tail -n +29 | xargs -r rm -f
echo "[$(date '+%F %T')] backup ok ${OUT} ($(du -k "$OUT" | cut -f1) KB)"

# 媒体附件（图片）备份：容器内 /app/uploads 打包，保留最近 7 份
if docker exec luntan-app test -d /app/uploads 2>/dev/null; then
  UP_OUT="/opt/luntan-backups/luntan-uploads-${STAMP}.tar.gz"
  UP_TMP="${UP_OUT}.tmp"
  if docker exec luntan-app tar -cz -C /app uploads > "$UP_TMP"; then
    mv "$UP_TMP" "$UP_OUT"
    ls -1t /opt/luntan-backups/luntan-uploads-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
    echo "[$(date '+%F %T')] uploads backup ok ${UP_OUT} ($(du -k "$UP_OUT" | cut -f1) KB)"
  else
    rm -f "$UP_TMP"
    notify "[luntan] 媒体附件备份失败 $(date '+%F %T')"
    echo "[$(date '+%F %T')] uploads backup failed" >&2
  fi
fi

DISK=$(df -P / | awk 'NR==2 {gsub(/%/,"",$5); print $5}')
if [ "${DISK:-0}" -ge 85 ]; then
  notify "[luntan] 磁盘使用率 ${DISK}%（$(date '+%F %T')）"
fi
