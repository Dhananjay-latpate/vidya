# Dedicated media worker on Railway (Option A)

Run **FFmpeg + R2 upload** on a **second Railway service** so student traffic and encoding do not share one container CPU.

## Architecture

```text
┌─────────────────────┐          ┌──────────────────────────┐
│ vidya (web/API)      │          │ vidya-media-worker       │
│ MEDIA_WORKER_INLINE  │  shared  │ VIDYA_PROCESS=media-worker│
│ =false               │── DB ───►│ (no HTTP, poll pending)  │
└──────────┬──────────┘          └────────────┬─────────────┘
           │                                     │
           └────────────── R2 (STORAGE_*) ────────┘
```

## Prerequisites

1. **Object storage** configured (you have this).
2. **Shared database** — both services must see the same lecture rows:
   - **Recommended:** Railway **PostgreSQL** + `DATABASE_URL` on **both** services ([postgres-railway.md](./postgres-railway.md)).
   - **SQLite on one volume** cannot be shared across two services; keep `MEDIA_WORKER_INLINE=true` until you use Postgres.

3. Masters/HLS on **R2** — worker does not need the lecture volume (temp encode under `VIDYA_DATA_PATH/media-work` in container disk is enough).

## Step 1 — Postgres (if still on SQLite)

1. Add **PostgreSQL** in the project.
2. On **vidya** service: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DATABASE_SSL=false` (typical for internal URL).
3. Run migrate once ([postgres-railway.md](./postgres-railway.md)).
4. Redeploy API; log should show `Database ready (postgres)`.

## Step 2 — New service: `vidya-media-worker`

1. Railway project → **New service** → **GitHub repo** → same `vidya` repo, same branch as production.
2. **Settings → Deploy:**
   - **Health check:** **None** (worker has no HTTP server).
   - Uses same **Dockerfile** as API (default).

3. **Variables** (copy from **vidya**):

| Variable | Web service | Worker service |
| --- | --- | --- |
| `VIDYA_PROCESS` | *(unset)* | `media-worker` |
| `MEDIA_WORKER_INLINE` | `false` | *(unset)* |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | same reference |
| `DATABASE_SSL` | `false` | `false` |
| `STORAGE_*` / `R2_*` | all | same |
| `MEDIA_WORKER_INTERVAL_MS` | optional | `15000` (faster than API default) |
| `MEDIA_WORKER_BATCH_SIZE` | — | `1` (raise only if CPU allows) |

4. **Do not attach** a volume to the worker (not needed when media is on R2).

5. **Vidya web service:** set `MEDIA_WORKER_INLINE=false` and redeploy.

## Step 3 — Verify

| Check | Where |
| --- | --- |
| API log | `inline worker disabled` |
| Worker log | `Starting dedicated media worker`, `db=postgres`, periodic `[media-worker] processed` |
| Teaching | Queue a small test upload → worker log shows encoding → lecture **Ready** |

Admin: `GET /api/admin/storage/health` (unchanged).

## Rollback

- Worker service: pause or delete.
- **vidya:** `MEDIA_WORKER_INLINE=true` → redeploy (encoding returns to API process).

## Optional tuning

| Variable | Purpose |
| --- | --- |
| `STORAGE_DELETE_LOCAL_MASTER` | Only on **API** (volume); worker ignores local masters after migration |
| `MEDIA_WORKER_BATCH_SIZE` | Jobs per tick on worker (default `1` — one FFmpeg at a time) |

---

See also [cloudflare-r2-railway.md](./cloudflare-r2-railway.md), [post-migration-checklist.md](./post-migration-checklist.md).