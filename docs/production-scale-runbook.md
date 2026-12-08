# Production scale runbook (Railway Pro + Cloudflare R2)

Practical path from the current preview stack to a **reliable ~5,000 learner** production, with proof via staged load tests.

## Architecture rule

| Plane | Where | Responsibility |
| --- | --- | --- |
| **Control** | Railway (Pro) | Auth, catalog, entitlements, `playback/grant`, progress, live orchestration |
| **Data** | Cloudflare R2 + CDN (and Stream for live) | All video bytes |

If segment bytes still flow through `*.railway.app` (`hls-api` / `legacy-api`), **do not** claim 5k concurrent readiness.

## Day-0 checklist (before open)

1. **Postgres** — `DATABASE_URL` on API and media-worker. Confirm `/api/health` → `dialect: "postgres"`.
2. **R2** — `STORAGE_*` set; admin storage health OK.
3. **CDN cutover** — R2 custom domain readable; set `STORAGE_CDN_BASE_URL`; redeploy; grant mode becomes `hls-cdn`.
4. **Media worker** — new Railway service `VIDYA_PROCESS=media-worker`; API `MEDIA_WORKER_INLINE=false`.
5. **Stream (if live)** — real Stream enabled; `STREAM_SIGNING_KEY_ID` + `STREAM_SIGNING_KEY_PEM`; `STREAM_DEV_MOCK` unset.
6. **Pool** — `DATABASE_POOL_MAX=25` (default) or higher within Postgres `max_connections`.
7. **Migrate** — Teaching → migrate remaining **Local disk** lectures to cloud HLS.
8. **Proof** — `BASE_URL=… npm run load:prove` then staged `npm run load:stage -- L0` … `L6`.

## Railway Pro sizing (starting point)

| Service | Replicas | Notes |
| --- | --- | --- |
| `vidya` API | 1 (then 2 after CDN + no legacy HLS) | Watch grant/login p95 at class start |
| `vidya-media-worker` | 1 | Job lease uses `SKIP LOCKED`; do not scale workers until lease is verified |
| Postgres | Pro tier | Connection headroom for pool × replicas |

Pro does **not** replace CDN egress. Keep Railway network-out for video near zero during herd tests.

## Load proof (practical environment)

Use **staging** that mirrors production (same CDN rules, Postgres, R2 prefix). Preview can run L0–L2 control-plane/HLS-api checks; L4–L6 require CDN.

```bash
export BASE_URL="https://your-staging.example"
export K6_USERNAME="loadtest-student"
export K6_PASSWORD="…"
export K6_LECTURE_ID="…"   # mediaStatus=ready, Cloud HLS
export K6_COURSE_ID="…"

npm run load:prove          # writes docs/load-test-reports/YYYY-MM-DD-readiness.md
chmod +x scripts/load-stage.sh
./scripts/load-stage.sh L0  # then L1… only advance on pass
```

Pass criteria: [load-testing-5k.md](./load-testing-5k.md) §3. Store reports under `docs/load-test-reports/`.

## What shipped for scale hardening

- Media job **lease** + Postgres `FOR UPDATE SKIP LOCKED` (+ SQLite optimistic claim)
- Stale `processing` reclaim via `MEDIA_JOB_LEASE_MS`
- Login / grant / progress **rate limits**
- Postgres pool default **25**
- `/api/health` scale snapshot (`cdnConfigured`, queue counts, `readyForHerdLoadTest`, warnings)
- k6 harness: control plane (real `playback/grant`), authorize bell, HLS segment loop
- `scripts/prove-scale.mjs` + `scripts/load-stage.sh` for staged proof

## Rollback

- Unset `STORAGE_CDN_BASE_URL` → falls back to `hls-api` (temporary, not for herd).
- Set `MEDIA_WORKER_INLINE=true` only if worker service is down (accept API CPU risk).
- Rate limits: raise `RATE_LIMIT_*_PER_MIN` if legitimate class-start is blocked.
