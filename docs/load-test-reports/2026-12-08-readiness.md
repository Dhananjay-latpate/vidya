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
| CDN configured (hls-cdn ready) | FAIL | cdnConfigured=undefined; preferred=undefined |
| Dedicated media worker preferred | FAIL | mediaWorkerInline=undefined |
| Not Stream mock in this environment | FAIL | streamMode=mock |
| readyForHerdLoadTest | FAIL | blocked by: unknown |

**Summary:** 4 passed, 4 failed.

## Health snapshot

```json
{
  "ok": true,
  "dialect": "postgres",
  "features": {
    "liveLecture": true,
    "streamDevMock": true,
    "streamConfigured": true,
    "streamMode": "mock",
    "streamArchiveToR2": false,
    "objectStorage": true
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
