#!/usr/bin/env bash
# Practical ramp helper — never jump straight to 5k.
# Usage: ./scripts/load-stage.sh L0|L1|L2|L3|L4|L5|L6
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGE="${1:-L0}"

: "${BASE_URL:?Set BASE_URL}"
: "${K6_USERNAME:?Set K6_USERNAME}"
: "${K6_PASSWORD:?Set K6_PASSWORD}"
: "${K6_LECTURE_ID:?Set K6_LECTURE_ID}"

if ! command -v k6 >/dev/null 2>&1; then
  echo "Install k6: https://grafana.com/docs/k6/latest/set-up/install-k6/"
  exit 2
fi

echo "==> prove-scale against ${BASE_URL}"
node "$ROOT/scripts/prove-scale.mjs" || {
  echo "Readiness has FAIL rows — continuing only for control-plane stages if you confirm."
  if [[ "$STAGE" == L4 || "$STAGE" == L5 || "$STAGE" == L6 ]]; then
    echo "Refusing ${STAGE} without herd readiness (CDN + Postgres)."
    exit 1
  fi
}

run_api() {
  local vus="$1" duration="$2"
  echo "==> control-plane VUs=${vus} duration=${duration}"
  K6_VUS="$vus" K6_DURATION="$duration" k6 run "$ROOT/tests/load/k6-api-control-plane.js"
}

run_bell() {
  local vus="$1"
  echo "==> authorize bell VUs=${vus}"
  K6_VUS="$vus" K6_RAMP=60s K6_HOLD=2m k6 run "$ROOT/tests/load/k6-authorize-bell.js"
}

run_hls() {
  local vus="$1" duration="$2" require_cdn="${3:-false}"
  echo "==> hls playback VUs=${vus} require_cdn=${require_cdn}"
  K6_VUS="$vus" K6_DURATION="$duration" K6_REQUIRE_CDN="$require_cdn" \
    k6 run "$ROOT/tests/load/k6-hls-playback.js"
}

case "$STAGE" in
  L0)
    run_api 20 2m
    ;;
  L1)
    run_api 50 5m
    run_bell 100
    ;;
  L2)
    run_api 100 5m
    run_hls 50 10m false
    ;;
  L3)
    run_api 250 10m
    run_bell 500
    run_hls 100 15m false
    ;;
  L4)
    run_api 500 15m
    run_hls 500 20m true
    run_bell 1000
    ;;
  L5)
    run_hls 2500 30m true
    run_api 500 20m
    ;;
  L6)
    run_bell 5000
    run_hls 5000 30m true
    run_api 1000 20m
    ;;
  *)
    echo "Unknown stage ${STAGE}. Use L0..L6"
    exit 2
    ;;
esac

echo "==> ${STAGE} complete. Archive k6 output under docs/load-test-reports/"
