# After cloud migration & encoding

Use this once Teaching shows **Cloud HLS** and `mediaStatus` is **Ready** for migrated lectures.

## 1. Verify (5 minutes)

- [ ] Play each migrated lecture on **mobile** (Wi‑Fi + cellular).
- [ ] Grant mode is **`hls-api`** (player / network: `/api/course/playback/hls/...`, not legacy stream).
- [ ] R2 bucket has `lectures/<id>/hls/` for each lecture.
- [ ] Try one **new upload** from Teaching (“Uploading to cloud…” in the bottom panel).

## 2. Free Railway volume (recommended)

When playback is good, on the **vidya** service:

```text
STORAGE_DELETE_LOCAL_MASTER=true
```

Redeploy. Local master files (>1 KB) are removed after HLS is ready; catalog rows and R2 assets stay.

Check Railway volume usage drops after the next encode/migrate cycle or redeploy-triggered worker pass.

## 3. Split encoding from the API (optional, before big traffic)

While volume is no longer needed for masters, a **second Railway service** can run FFmpeg so uploads don’t compete with students:

| Service | `MEDIA_WORKER_INLINE` | Start command |
| --- | --- | --- |
| **vidya** (web) | `false` | default image (API) |
| **vidya-media-worker** | unset / false | `npm run worker:media -w backend` |

Both need the same **STORAGE_** / **R2_** vars and **`DATABASE_URL`** (or same volume path if still on SQLite).

See [cloudflare-r2-railway.md](./cloudflare-r2-railway.md) §3.

## 4. No custom domain yet

- Leave **`STORAGE_CDN_BASE_URL` unset** — students use **`hls-api`** through Railway.
- R2 **CORS** origin = your `*.up.railway.app` app URL only.

When you add a domain later: [cdn-custom-domain.md](./cdn-custom-domain.md).

## 5. Scale path (in order)

| Step | When | Doc |
| --- | --- | --- |
| Control-plane load test | Before claiming 2k+ concurrent | [load-testing-5k.md](./load-testing-5k.md), [tests/load/README.md](../tests/load/README.md) |
| PostgreSQL | Before 2+ API replicas | [postgres-railway.md](./postgres-railway.md) |
| CDN custom domain | When API HLS becomes hot | [cdn-custom-domain.md](./cdn-custom-domain.md) |

---

Related: [production-scaling-cost.md](./production-scaling-cost.md) §6.1.