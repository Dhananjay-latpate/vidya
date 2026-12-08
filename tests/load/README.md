# Load tests (practical staging)

Control-plane and HLS/CDN harnesses for proving VIDYA can serve ~5,000 learners safely. Full scenario map: [docs/load-testing-5k.md](../../docs/load-testing-5k.md). Production ops: [docs/production-scale-runbook.md](../../docs/production-scale-runbook.md).

## Prerequisites

1. [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) on the runner.
2. Staging (or preview) with a **student** user enrolled on a **ready** Cloud HLS lecture.
3. For herd proof (L4+): `STORAGE_CDN_BASE_URL` live so grants return `mode: "hls-cdn"`.
4. **Do not** run L4–L6 against production without ops approval.

## Quick proof

```bash
export BASE_URL="https://academy-ui-preview-production.up.railway.app"
npm run load:prove
# → docs/load-test-reports/YYYY-MM-DD-readiness.md (PASS/FAIL checklist)
```

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `BASE_URL` | Yes | Staging origin |
| `K6_USERNAME` / `K6_PASSWORD` | Yes | Student credentials |
| `K6_LECTURE_ID` | Yes | Ready lecture UUID |
| `K6_COURSE_ID` | Recommended | For progress posts |
| `K6_VUS` | No | Virtual users |
| `K6_DURATION` | No | Hold duration |
| `K6_REQUIRE_CDN` | No | `true` fails unless grant mode is `hls-cdn` |

## Scripts

| npm script | File | Purpose |
| --- | --- | --- |
| `load:prove` | `scripts/prove-scale.mjs` | Health/scale readiness report |
| `load:api` | `k6-api-control-plane.js` | Login + **real** `playback/grant` + progress + home |
| `load:bell` | `k6-authorize-bell.js` | S5 class-start authorize spike |
| `load:hls` | `k6-hls-playback.js` | Manifest + segment loop (CDN or hls-api) |
| `load:stage` | `scripts/load-stage.sh` | L0–L6 ramp (refuses L4+ without herd readiness) |

```bash
export BASE_URL=… K6_USERNAME=… K6_PASSWORD=… K6_LECTURE_ID=… K6_COURSE_ID=…

npm run load:api
K6_VUS=200 K6_DURATION=5m npm run load:bell
K6_VUS=50 K6_DURATION=10m npm run load:hls
K6_REQUIRE_CDN=true K6_VUS=50 npm run load:hls

chmod +x scripts/load-stage.sh
./scripts/load-stage.sh L0   # then L1, L2… on pass only
```

## What “proof” means

| Claim | Evidence |
| --- | --- |
| Control plane OK | k6 thresholds on login / authorize / progress |
| Video off Railway | Grant `mode=hls-cdn` + Cloudflare cache hit ≥ 90% + Railway egress negligible |
| Encode safe under workers | Media lease (`SKIP LOCKED`) + single worker first |
| Ready for herd | `/api/health` → `scale.readyForHerdLoadTest: true` |

Archive k6 JSON/summary under `docs/load-test-reports/` using the template in the 5k doc.
