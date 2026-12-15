#!/bin/bash
set -euo pipefail
mkdir -p /opt/luntan-backups
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="/opt/luntan-backups/luntan-${STAMP}.sql.gz"
TMP="${OUT}.tmp"
docker exec luntan-db pg_dump -U luntan -d luntan --no-owner --no-privileges | gzip > "$TMP"
if [ "$(stat -c%s "$TMP")" -lt 200 ]; then
  echo "[$(date '+%F %T')] dump too small, abort" >&2
  rm -f "$TMP"
  exit 1
fi
mv "$TMP" "$OUT"
ls -1t /opt/luntan-backups/luntan-*.sql.gz 2>/dev/null | tail -n +29 | xargs -r rm -f
echo "[$(date '+%F %T')] backup ok ${OUT} ($(du -k "$OUT" | cut -f1) KB)"
