#!/bin/sh
set -e

mkdir -p /data/assets /data/media

for f in /app/defaults/*; do
  [ -f "$f" ] || continue
  filename=$(basename "$f")
  if [ ! -f "/data/assets/$filename" ]; then
    cp "$f" "/data/assets/$filename"
  fi
done

if [ "$VIDYA_PROCESS" = "media-worker" ]; then
  echo "Starting dedicated media worker (VIDYA_PROCESS=media-worker)"
  exec node /app/backend/scripts/media-worker.js
fi

if [ "$VIDYA_PROCESS" = "teacher-portal" ]; then
  echo "Starting teacher portal → Cloudflare R2 (VIDYA_PROCESS=teacher-portal)"
  DATA_DIR="${VIDYA_DATA_PATH:-/tmp/vidya-portal-data}"
  mkdir -p "$DATA_DIR"
  export VIDYA_DATA_PATH="$DATA_DIR"
  export NODE_PATH=/app/backend/node_modules
  exec node /app/teacher-portal/api-server.mjs
fi

exec node /app/backend/index.js
