# VIDYA production scaling, cost, and delivery architecture

This document summarizes the **read-only production audit** (December 2025), follow-on architecture decisions for **DEXTIFY / Railway production**, and the **target design** for roughly **2,000–3,000 concurrent viewers** in normal operation with **capacity to pass validation at 5,000** concurrent streams—without compromising playback quality on mobile and PWA clients.

It is a **planning and rollout guide**. See **§6.1 Implementation status** for what is already shipped.

### 6.1 Implementation status (December 2025)

| Phase | Status |
| --- | --- |
| A — Object storage + studio upload | **Shipped** (R2 client, lecture fields, direct multipart upload in PR #11, legacy multer fallback) |
| B — Upload-time HLS worker | **Shipped** (inline worker; `pending` → HLS on R2) |
| C — CDN | **Partial** — `hls-api` in production; custom domain guide in [cdn-custom-domain.md](./cdn-custom-domain.md) |
| D — PostgreSQL | **Ready to enable** — `DATABASE_URL` + [postgres-railway.md](./postgres-railway.md); SQLite fallback when unset |
| E — Legacy migration | **Shipped** — Teaching migrate + worker; optional `STORAGE_DELETE_LOCAL_MASTER` after verify ([post-migration-checklist.md](./post-migration-checklist.md)) |

5k load validation and full CDN cutover remain open (§7–8).

---

## 1. Executive summary

| Topic | Current state | Target state |
| --- | --- | --- |
| Lecture storage | Local disk on Railway volume (`multer.diskStorage`, `Lecture.path`) | Object storage (e.g. **Cloudflare R2**) for masters and pre-encoded **HLS** |
| Video delivery | Bytes flow through **Express** (`/api/course/stream`, HLS session routes) | **CDN** serves manifests and segments; API is **control plane** only |
| Transcoding | On-demand per viewer, **max 3** FFmpeg sessions per API process | **Upload-time / background worker** encodes once per lecture |
| Database | **SQLite** on persistent volume | **PostgreSQL** before horizontal API scaling |
| Cost driver | Video egress and CPU on a single Railway service | Predictable **storage** + CDN delivery; egress-free R2 model when paired with Cloudflare |
| Scale target | Suitable for pilot / light load | Validated for **5k concurrent streams** (load test), designed for **2–3k** steady |

**Recommendation:** Keep the current Railway deployment running while building the next version on a feature branch. Verify bucket and environment variables in Railway without destructive changes. Do not route multi-gigabyte lecture traffic through the API at 5k concurrency.

---

## 2. Problem statement

Lectures are typically **one to two hours** and **1–3 GB** as uploaded masters. Thousands of students watching at the same time implies:

- **~4–10 Gbps** of video throughput (assuming ~2 Mbps average delivered bitrate at 2k–5k viewers).
- Heavy **R2/API read** load if every segment is a cache miss.
- **SQLite** and in-memory **HLS session** state that do not safely scale across multiple API replicas today.

The existing Railway **object storage bucket** (`vidya-lectures`) may exist in the project, but the inspected application code does **not** use an S3 client; upload and playback remain **filesystem-based**. Environment names like `R2_*` in Railway or `.env.example` are not proof that Cloudflare R2 is wired end-to-end until verified in the Variables tab and in code.

---

## 3. Why upload ≠ ready-to-stream on mobile

Students need **adaptive HTTP streaming (HLS)**, not a single large raw file pulled through the app server.

| Upload (master) | Playback (what clients need) |
| --- | --- |
| One large file (MP4/MKV/MOV) | **Playlist** (`.m3u8`) plus **small segments** (typically 4–6 s) |
| One quality | **Multiple renditions** (e.g. 360p / 480p / 720p) for network adaptation |
| Codec may not be H.264 + AAC | **H.264 + AAC** in TS or fMP4 for broad mobile support |
| `moov` atom may be at end of file | **Fast start** and reliable **seek** |

VIDYA already performs **stream prep** (`optimizeVideoForStreaming`) and **on-demand HLS** (`hlsSession.js` with `MAX_ACTIVE_SESSIONS = 3`). That pattern works for small pilots; at 5k viewers it becomes a **bandwidth and CPU bottleneck**.

**Middle processes (required once per lecture, not once per viewer):**

1. Store master in object storage (multipart upload preferred for large files).
2. **FFmpeg** produces HLS renditions and uploads them to object storage.
3. Validate playlists and segment integrity; mark lecture **ready**.
4. At playback, API returns **authorized CDN URLs**; clients never download the full master through Railway.

---

## 4. Target architecture

```text
┌─────────────────────────────────────────────────────────────────┐
│ Clients (PWA / mobile / web)                                     │
└────────────┬───────────────────────────────┬────────────────────┘
             │ login, catalog, progress       │ HLS manifest + segments
             ▼                                ▼
┌────────────────────────┐          ┌─────────────────────────────┐
│ Railway: VIDYA API      │          │ Cloudflare CDN               │
│ (auth, entitlements)    │          │ (cached segments, low latency)│
└────────────┬───────────┘          └──────────────┬──────────────┘
             │                                      │
             ▼                                      ▼
┌────────────────────────┐          ┌─────────────────────────────┐
│ PostgreSQL              │          │ Cloudflare R2                 │
│ users, courses, progress  │          │ masters + HLS object prefixes │
└────────────────────────┘          └─────────────────────────────┘
             ▲
             │ enqueue
┌────────────────────────┐
│ Transcode worker        │
│ FFmpeg → upload HLS     │
└────────────────────────┘
```

### Control plane (Railway API)

- Authentication and sessions.
- Course and lecture metadata.
- **Playback authorization** (signed URLs, short-lived tokens, or CDN auth integration).
- Progress and analytics (batched writes, not per video segment).

### Data plane (R2 + CDN)

- All **video bytes**.
- **Immutable** segment objects with long cache lifetimes.
- Master playlist may use shorter TTL or signed access depending on privacy model.

### Private lectures

Do not make buckets public. Students receive **time-limited** access to manifests and segments. Implementation depends on Cloudflare features (signed URLs, Workers, token auth). The API must never expose bucket root credentials to clients.

---

## 5. Cost strategy (performance without compromise)

Primary cost levers, in order:

1. **Never bill video egress through Railway** — offload to R2 + Cloudflare CDN ([R2 pricing](https://developers.cloudflare.com/r2/pricing/): no egress fee; pay storage and operation classes).
2. **Maximize CDN cache hit ratio (bytes)** — goal **≥ 90–95%** of segment bytes from edge. Use immutable segment paths and long `Cache-Control` on segments; shorter or signed policy on master playlist if needed.
3. **Encode once** — worker cost scales with **new lectures**, not concurrent viewers.
4. **Right-size the bitrate ladder** for education content — avoid storing 4K ladders for slide+talking-head sources.

### Recommended default ladder (lectures)

| Rendition | Target video bitrate | Notes |
| --- | --- | --- |
| 360p | ~0.8–1.0 Mbps | Data saver / poor networks |
| 480p | ~1.2–1.8 Mbps | Sensible mobile default |
| 720p | ~2.5–3.5 Mbps | Wi‑Fi / good 4G |
| 1080p | Optional | Only when source truly benefits (fine text on board) |

- Audio: **96–128 kbps** AAC.
- Do not generate rungs above source resolution.
- Internally, `transcode.js` supports a wide ladder; production policy should **cap** rungs for cost and storage.

### Storage lifecycle

| Policy | Benefit |
| --- | --- |
| Keep **HLS** as canonical playback assets | CDN-friendly |
| Move or delete **master** after validated transcode | ~50% storage savings (tradeoff: re-encode needs master) |
| Optional **Infrequent Access** class for cold masters | Lower $/GB for archives |

### Capacity planning

| Concurrent viewers | Approx. video throughput (@ 2 Mbps avg) |
| --- | --- |
| 2,000 | ~4 Gbps |
| 3,000 | ~6 Gbps |
| 5,000 | ~10 Gbps |

Design CDN and caching for the **5k** figure; size Railway API for **control-plane** QPS, not gigabits of video.

---

## 6. Implementation phases

Execute on a branch such as `feat/object-storage-playback`. See [load-testing-5k.md](./load-testing-5k.md) for exit criteria per phase.

### Phase A — Object storage integration (no mass migration yet)

| Area | Changes |
| --- | --- |
| New `backend/utils/objectStorage.js` | S3-compatible client (`@aws-sdk/client-s3`), head/get/put, multipart |
| `videoStorage.js` | New uploads → object keys; **local fallback** for legacy `Lecture.path` |
| `Lecture` model | Nullable `storageProvider`, `objectKey`, `processingStatus`, `hlsManifestKey` |
| Studio routes/controllers | Upload initiate + finalize; staff auth on both steps |
| `course.js` | Authorized playback for object-backed lectures; retain legacy routes |

Use logical env names after verification:

```env
STORAGE_PROVIDER=s3
STORAGE_ENDPOINT=
STORAGE_BUCKET=
STORAGE_REGION=
STORAGE_ACCESS_KEY_ID=
STORAGE_SECRET_ACCESS_KEY=
```

In Railway, prefer **variable references** to the bucket; do not commit secrets.

### Phase B — Upload-time HLS worker

- Queue job on upload complete (`pending` → `processing` → `ready` | `failed`).
- Worker runs FFmpeg ladder (policy above), uploads to `lectures/{id}/hls/`.
- Verify segment list against playlist before `ready`.
- Remove on-demand transcoding from the **hot playback path** for new content.

### Phase C — CDN in front of R2

- Custom domain on Cloudflare, cache rules for `*.ts` / `*.m4s` / variant playlists.
- API returns signed or tokenized manifest URL to the client (`VideoPlayer.jsx` loads CDN base, not `/api/course/hls/...` for new lectures).

### Phase D — PostgreSQL and sessions

- Migrate SQLite data with row-count checks.
- Session store on PostgreSQL.
- Versioned migrations instead of ad hoc startup `ALTER`.
- **Second API replica** only after this phase and load tests pass.

### Phase E — Legacy content migration

- Background job: copy local file → R2 → transcode → flip metadata → optional local delete after soak period.
- Rollback: keep DB flags to serve local path if object missing.

---

## 7. Production safety checklist

Before any production cutover:

- [ ] Record deployed commit SHA; document rollback procedure.
- [ ] Backup SQLite and document lecture paths on volume.
- [ ] Verify storage endpoint, bucket, region, and credential references **without** printing secrets.
- [ ] Staging: upload → transcode → CDN playback on real mobile client.
- [ ] Legacy lectures still play during dual-read period.
- [ ] Login, staff upload, session cookies behind `TRUST_PROXY` / `SESSION_SECURE`.
- [ ] Load test per [load-testing-5k.md](./load-testing-5k.md).
- [ ] GPLv3 notices and `LICENSE.txt` preserved in distribution.

---

## 8. Order of execution

1. **Now:** Verify Railway bucket variables and bucket contents (read-only).
2. **Branch:** Phase A + staging bucket tests.
3. **Worker + CDN:** Phases B and C; subjective QA on buffering and quality.
4. **Postgres:** Phase D on staging, then production maintenance window.
5. **Migration:** Phase E for existing volume-based lectures.
6. **Load test ladder:** 50 → 100 → 250 → 500 → 1,000 → 2,500 → **5,000** concurrent **playback-shaped** traffic.

A passing **5k** result requires **rebuffering and time-to-first-frame** metrics, not only HTTP 200 on API health checks.

---

## 9. Current codebase references (baseline)

| Concern | Location |
| --- | --- |
| Disk upload | `backend/utils/videoStorage.js` |
| On-demand HLS | `backend/utils/hlsSession.js` (`MAX_ACTIVE_SESSIONS = 3`) |
| Stream prep | `backend/utils/streamPrepare.js` |
| Playback routes | `backend/routes/course.js` |
| Player URLs | `src/components/VideoPlayer/VideoPlayer.jsx` |
| SQLite | `backend/config/database.js` |
| R2 placeholders | `.env.example` (not wired in `backend/package.json` today) |

---

## 10. Related documents

- [Load testing plan for 5k concurrent viewers](./load-testing-5k.md)
- [Load test tooling (`tests/load/`)](../tests/load/README.md)
- [README — Railway deploy](../README.md#deploy-to-railway-production-backend)

---

*Last updated: December 2025 (DEXTIFY production planning).*