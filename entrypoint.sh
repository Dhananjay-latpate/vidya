#!/bin/sh
set -e

mkdir -p /data/assets /data/media
mkdir -p "${VIDYA_DATA_PATH:-/data}/media-work"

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

exec node /app/backend/index.js
