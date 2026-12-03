#!/usr/bin/env sh
set -e
ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TAG="${1:-vidya-gpu-worker:latest}"
echo "Building GPU worker image: $TAG"
docker build -f Dockerfile.gpu -t "$TAG" .

if [ -n "${GPU_WORKER_PUSH:-}" ]; then
  echo "Pushing $GPU_WORKER_PUSH"
  docker tag "$TAG" "$GPU_WORKER_PUSH"
  docker push "$GPU_WORKER_PUSH"
fi

echo "Done. Set RUNPOD_ENCODER_IMAGE to the pushed tag (e.g. ghcr.io/owner/vidya-gpu-worker:latest)."