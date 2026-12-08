# Scale readiness — 2026-12-08

## Target
- Environment: `https://academy-ui-preview-production.up.railway.app`
- Claim: ~5,000 registered users; validate concurrent herd after CDN cutover
- Commit: _(fill after git rev-parse)_

## Automated checks (`scripts/prove-scale.mjs`)

| Check | Result | Detail |
| --- | --- | --- |
| health HTTP 200 | PASS | status=200 |
| health.ok | PASS | true |
| Postgres dialect | PASS | dialect=postgres |
| Object storage enabled | PASS | objectStorage=true |
| CDN configured (hls-cdn ready) | PASS | cdnConfigured=true; preferred=hls-cdn |
| Dedicated media worker preferred | PASS | mediaWorkerInline=false |
| Not Stream mock in this environment | FAIL | streamMode=mock |
| readyForHerdLoadTest | PASS | CDN + Postgres + storage look ready for S2 herd |

**Summary:** 7 passed, 1 failed.

## Health snapshot

```json
{
  "ok": true,
  "dialect": "postgres",
  "pool": {
    "max": 25
  },
  "features": {
    "liveLecture": true,
    "streamDevMock": true,
    "streamConfigured": true,
    "streamMode": "mock",
    "streamArchiveToR2": false,
    "objectStorage": true,
    "cdnConfigured": true,
    "mediaWorkerInline": false
  },
  "playback": {
    "preferredModeWhenReady": "hls-cdn",
    "cdnBaseHost": "pub-6cb3c6615db745488af6bf52c35f9dd0.r2.dev"
  },
  "mediaQueue": {
    "uploading": 0,
    "pending": 0,
    "ready": 1,
    "failed": 0,
    "processing": 0
  },
  "scale": {
    "readyForHerdLoadTest": true,
    "targetRegisteredUsers": 5000,
    "targetConcurrentSteady": "2000-3000",
    "targetConcurrentPeak": 5000,
    "warnings": [
      "STREAM_DEV_MOCK is enabled — not production-ready for real live."
    ]
  },
  "db": {
    "reachable": true,
    "dialect": "postgres"
  }
}
```

## Practical load sequence (staging)

Run only after the FAIL rows above are fixed (or knowingly accepted for a partial control-plane run).

```bash
export BASE_URL="https://academy-ui-preview-production.up.railway.app"
export K6_USERNAME=...
export K6_PASSWORD=...
export K6_LECTURE_ID=...   # Cloud HLS / ready lecture
export K6_COURSE_ID=...

# L0 smoke — control plane
K6_VUS=20 K6_DURATION=2m npm run load:api

# L1 — authorize bell
K6_VUS=100 K6_RAMP=60s K6_HOLD=2m npm run load:bell

# L2 — HLS / CDN segments (set K6_REQUIRE_CDN=true after CDN cutover)
K6_VUS=50 K6_DURATION=10m npm run load:hls
K6_REQUIRE_CDN=true K6_VUS=50 npm run load:hls   # hard fail unless mode=hls-cdn

# Ramp toward 5k only on staging with CDN proof (see docs/load-testing-5k.md §6)
```

## Sign-off

- [ ] Engineering: control-plane SLOs met at target stage
- [ ] Engineering: CDN byte hit ≥ 90% (Cloudflare analytics) for herd stage
- [ ] Ops: Railway video egress negligible vs CDN
- [ ] Product: canary cohort before full open
