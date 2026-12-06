# Live lecture architecture (VIDYA)

**Status:** Architecture decision + concrete integration plan.  
**Date:** 2026-12-06 (Asia/Calcutta)  
**Related:** [platform-architecture-and-algorithms.md](./platform-architecture-and-algorithms.md), [cloudflare-r2-railway.md](./cloudflare-r2-railway.md), [production-scaling-cost.md](./production-scaling-cost.md)

**Hard product rule:** A live class must land as a normal studio lecture in the **same course**, **same section**, and with the **same title** the teacher entered — identical catalog placement to Teaching uploads today (`resolveUploadTarget` in `studioDirectUpload.js`).

---

## 1. Verdict

| Option | Role for VIDYA |
| --- | --- |
| **Cloudflare Stream Live (RTMPS/SRT + automatic recording + HLS)** | **Primary** — live broadcast and post-class recording |
| **Existing R2 + media-worker HLS pipeline** | **VOD home** — optional copy of recordings into `vidya-lectures` for catalog parity |
| **[gwuhaolin/livego](https://github.com/gwuhaolin/livego)** | **Not for Railway/Cloudflare production** — optional air-gapped self-host only |
| **Stream WHIP/WebRTC** | **Not yet for stored lectures** — browser go-live without recording/HLS today |
| **Cloudflare RealtimeKit** | **Later** — interactive two-way rooms (office hours), not one-to-many lectures |

**Why:** VIDYA already treats Railway as the **control plane** and Cloudflare as the **media plane** (R2, CDN). livego would put ingest, packaging, and viewer bytes back on a self-managed origin, fighting that design. Stream Live keeps media on Cloudflare’s edge, adds ABR + recording without new FFmpeg live infra, and plugs into the existing entitlement + `playback/grant` pattern.

---

## 2. Current system (baseline audit)

VIDYA is a **VOD LMS**, not a live classroom product yet.

```text
Teacher upload / folder scan
        │
        ▼
 Lecture (mediaStatus: pending → processing → ready)
        │
        ▼
 Railway media-worker (FFmpeg ladder 360/480/720)
        │
        ▼
 Cloudflare R2  lectures/{id}/hls/...
        │
        ▼
 POST /api/course/playback/grant  →  hls-cdn | hls-api | legacy-api
        │
        ▼
 VideoPlayer.jsx
```

| Layer | Today | Evidence |
| --- | --- | --- |
| API / catalog / auth | Express on Railway | `backend/`, `railway.toml` |
| Object storage | Cloudflare R2 `vidya-lectures` | `docs/cloudflare-r2-railway.md` |
| Encode | Upload-time VOD HLS worker | `mediaPipeline.js`, `hlsPackager.js` |
| Playback | Grant → CDN or API HLS gateway | `playbackGrant.js`, `VideoPlayer.jsx` |
| Entitlement | Course visibility / enrollment | `entitlement.js` |
| Live ingest / SFU / RTMP | **None** | Architecture doc: live classes out of v1 scope |

Reusable for live: entitlement, studio ownership, lecture catalog, grant API, player shell, R2 layout, media-worker for optional re-pack.

Missing for live: session model, ingest credentials, live grant mode, connect/disconnect webhooks, recording → lecture attach, live UI states.

---

## 3. livego library audit

[gwuhaolin/livego](https://github.com/gwuhaolin/livego) — MIT, ~10k stars, Go RTMP/HLS/HTTP-FLV server.

### What it does well

- Simple RTMP ingest → RTMP / HTTP-FLV / HLS playback
- Docker one-liner; low learning curve for demos
- Optional FLV dump to disk (`flv_dir`)
- Pure Go, cross-platform; useful for local labs

### Gaps vs VIDYA production goals

| Requirement | livego | Impact |
| --- | --- | --- |
| Adaptive bitrate for mobile India networks | Single published bitrate (no managed ladder) | Buffering / quality issues at class scale |
| Edge delivery at 2–5k viewers | Origin HTTP ports `:7001` / `:7002` | All viewers hit your VM unless you build CDN yourself |
| Auth / entitlement | Control API `GET /control/get?room=…` is open by default | Stream-key leakage risk |
| Signed playback | Not built-in | Conflicts with private-course model |
| Seamless store-as-lecture | Raw FLV files, not VIDYA’s HLS ladder on R2 | Extra FFmpeg + upload job anyway |
| Cloudflare stack fit | None | Duplicate media plane beside R2/Stream |
| Railway fit | Needs TCP **1935** + multiple ports, sticky process | Awkward vs current HTTP Docker service |
| Ops | You own TLS, reconnect, multi-instance, monitoring | High ongoing cost for “seamless” UX |

**Conclusion:** livego is a fine **demo / air-gapped** RTMP relay. It is the wrong primary media plane for a product already standardized on Cloudflare + Railway control plane.

---

## 4. Recommended architecture (Cloudflare Stream Live)

### 4.1 Product shape

**One-to-many lecture broadcast** (teacher → many students), then **automatic VOD lecture** in the same course.

Interactive features (chat, hand-raise) are **data-plane side channels** (WebSocket/DO later), not the video path. Two-way video (RealtimeKit) is a separate product later.

### 4.2 Media flow

```text
Teacher (OBS / RTMPS mobile encoder)
        │  RTMPS or SRT
        ▼
 Cloudflare Stream Live Input
   ├── Live HLS/DASH → students (edge)
   └── Automatic recording → Stream video (ready ~60s after end)
            │
            ├─ Path A (default): play VOD from Stream (signed URLs)
            └─ Path B (optional): enable MP4 download → PUT R2 master
                    → existing media-worker → lectures/{id}/hls/
```

**Path A** is fastest to ship and most seamless (live URL and recording share Stream playback).  
**Path B** keeps long-term catalog storage only in R2 if you want one object store and one player mode (`hls-cdn` / `hls-api`).

### 4.3 Why not WHIP-first for v1

Stream WHIP/WebRTC gives **browser go-live** and sub-second latency, but today:

- WHIP inputs are **not recorded**
- WHIP does **not** play out as HLS/DASH (WHEP only)

For VIDYA’s hard requirement — **store the lecture** — v1 teacher ingest must be **RTMPS/SRT** (OBS Studio, mobile RTMP apps, or hardware encoders). Browser WHIP can be a later enhancement once Cloudflare supports recording, or via a separate local MediaRecorder upload after class.

### 4.4 Catalog placement (match Teaching upload)

Today’s upload path (`CourseStudio` → `startUpload` → `initStudioDirectUpload`):

1. Teacher picks **course**, **section**, and **lecture title**.
2. `resolveUploadTarget` sanitizes the title, assigns the next `NN` number, writes an empty `NN Title.mp4` under the course folder, and `syncCourseDirectory` registers a `Lecture` with `cleanedName` from that title.
3. Bytes land on R2; worker sets `mediaStatus = ready`.

**Live must reuse that placement contract.**

At **Go live / schedule** time (not after recording):

1. Teacher picks the same three fields: `courseId`, `sectionId`, `title` (plus optional schedule time).
2. Call shared helper extracted from `resolveUploadTarget` (e.g. `registerStudioLectureSlot({ courseId, sectionId, title, ext: ".mp4", user })`).
3. Create the **empty catalog row immediately** → `LiveSession.lectureId` is set from minute zero.
4. Lecture fields while live / processing:

| Field | Value |
| --- | --- |
| `SectionId` | Chosen section (same as upload) |
| `cleanedName` / `originalName` | From teacher title (`NN Title.mp4`) |
| `publishStatus` | `draft` until VOD ready, then `published` (or teacher toggle) |
| `mediaStatus` | `live` while broadcasting → `processing` after end → `ready` when replayable |
| `storageProvider` | `stream` (Path A) or later `s3` after R2 pack (Path B) |
| `qualityMetadata` | May include `{ streamVideoId, liveSessionId }` |

Students already see the lecture row in the course outline (locked / “Live now” / “Saving…”). When recording is ready, **the same row** becomes playable — no orphan recording and no wrong-course attachment.

### 4.5 Control-plane lifecycle

New entity **`LiveSession`** (do not overload `Lecture.scheduledAt`, which is drip unlock only):

| Field | Purpose |
| --- | --- |
| `id`, `courseId`, `sectionId`, `hostUserId` | Scope + ownership (section required, same as upload) |
| `title` | Exact lecture title used for catalog naming |
| `lectureId` | **Required from create** — pre-registered studio lecture |
| `scheduledStartAt` | Optional schedule |
| `status` | `scheduled` → `waiting` → `live` → `ending` → `processing_vod` → `ready` \| `failed` |
| `streamLiveInputId` | Cloudflare Live Input UID |
| `streamVideoId` | Active / resulting Stream video UID |
| `playbackProvider` | `stream` \| `r2` |

**State machine**

```text
teacher Go live (courseId, sectionId, title)
  → registerStudioLectureSlot(...)  // SAME placement as upload
  → create Stream live_input (recording.mode=automatic, requireSignedURLs=true)
     meta: { vidyaLectureId, vidyaLiveSessionId, courseId, title }
  → LiveSession { lectureId, status=waiting }
  → return RTMPS url + stream key ONLY to host

encoder connects
  → webhook live_input.connected → status=live
  → Lecture.mediaStatus=live; students grant live-hls for that lectureId

encoder disconnects (timeoutSeconds handles flaps)
  → webhook live_input.disconnected → status=processing_vod
  → Lecture.mediaStatus=processing  // player: "Saving lecture…"

Stream video state → ready (~60s)
  → UPDATE same Lecture (do not create a second row)
     mediaStatus=ready, storageProvider=stream, qualityMetadata.streamVideoId=...
     publishStatus=published (default)
  → LiveSession.status=ready
  → grant mode stream-vod for that lectureId
```

### 4.6 API surface (additive)

| Method | Path | Body / notes | Role |
| --- | --- | --- | --- |
| `POST` | `/api/studio/courses/:courseId/live-sessions` | `{ sectionId, title, scheduledStartAt? }` — creates lecture slot + Stream input | Teacher |
| `GET` | `/api/studio/live-sessions/:id/broadcast` | Host-only RTMPS/SRT credentials | Teacher |
| `POST` | `/api/studio/live-sessions/:id/end` | Disable input (`enabled: false`) | Teacher |
| `GET` | `/api/course/live-sessions/active?courseId=` | Student-facing live rows for a course | Student |
| `POST` | `/api/course/playback/grant` | Unchanged path; for live lectures returns `live-hls` / `stream-vod` | Student |
| `POST` | `/api/webhooks/cloudflare-stream` | `connected` / `disconnected`; then poll video ready → finalize lecture | System |

Reuse course ownership + `canPlayLecture` before credentials or grants.

### 4.7 Playback grant modes

Extend `playbackGrant.js` / `VideoPlayer.jsx` — **grant is always by `lectureId`** (same as upload):

| Mode | When | Client |
| --- | --- | --- |
| `live-hls` | Linked `LiveSession.status === live` | Signed Stream HLS |
| `stream-vod` | `mediaStatus === ready` + Stream video id | Signed Stream HLS for recording |
| existing `hls-cdn` / `hls-api` | Path B after R2 pack | Unchanged |

Seamless UX rules:

1. Same player shell for live and VOD (badge: Live / Saving… / Replay).
2. On disconnect, show “Saving lecture…”; poll grant until `stream-vod` or R2 ready (≤ ~90s typical).
3. Auto-reload into replay **on the same lecture route** (`/course/play/:id`).
4. Prefer `hls.js` for non-Safari live ABR; Safari can keep native HLS.
5. Never put Stream keys in student responses.

### 4.8 Storage policy

| Asset | Store where | Why |
| --- | --- | --- |
| Catalog row (course / section / title) | Existing `Lecture` under chosen section | Parity with Teaching upload |
| Live bytes | Stream edge only | No Railway egress |
| Immediate replay | Stream video UID on **same** `Lecture` | Ready in ~60s |
| Long-term institute archive (optional Path B) | R2 master + existing worker HLS | One object store with current CDN modes |
| Metadata / entitlement | Postgres/SQLite | Existing models |

Billing awareness (Stream): recorded minutes + delivered minutes. Cap session length and set `deleteRecordingAfterDays` when appropriate.

### 4.9 Security

- Host credentials: short-lived UI fetch; rotate keys on leak (`rotate_keys`).
- Student playback: `requireSignedURLs: true`; bind grants to entitled `userId` + TTL (align with 15‑minute VOD grant).
- Webhook endpoint: verify Cloudflare notification authenticity; idempotent status updates keyed by `liveSessionId` / `lectureId`.
- Disable live input when teacher ends class so late publishers cannot reopen the room.

---

## 5. Comparison matrix

| Criterion | livego on Railway | Cloudflare Stream Live |
| --- | --- | --- |
| Fits current Cloudflare + R2 design | Poor | Excellent |
| ABR / mobile quality | DIY | Built-in |
| Scale to thousands of viewers | Origin bottleneck | Global edge |
| Auto record → replay | DIY FLV + FFmpeg | Automatic (~60s) |
| Signed / entitled playback | DIY | Native signed URLs |
| Teacher UX | OBS → your RTMP host | OBS → `live.cloudflare.com` |
| Browser go-live + store | Possible (complex) | WHIP without record today → RTMPS for v1 |
| Ops burden | High | Low |
| Self-host / air-gap | Strong | Requires Cloudflare |

---

## 6. Integration plan (implementation checklist)

This is the ordered build plan. Each phase is shippable behind `FEATURE_LIVE_LECTURE`.

### 6.1 Prerequisites (ops)

| Item | Detail |
| --- | --- |
| Cloudflare Stream subscription | Same account as R2 (`5f1f9ca13066f80636e2a411596e9552`) |
| API token | Account permission: Stream Edit + Stream Read |
| Railway secrets | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_API_TOKEN`, `STREAM_WEBHOOK_SECRET` (or notification destination secret) |
| Feature flag | `FEATURE_LIVE_LECTURE=true` on API (default false) |
| Optional | `STREAM_CUSTOMER_CODE` / subdomain for manifest host; `STREAM_SIGNING_KEY_ID` + `STREAM_SIGNING_JWK` for signed playback |

### 6.2 Shared studio placement helper (do first)

Extract from `backend/services/studioDirectUpload.js`:

```text
registerStudioLectureSlot({ courseId, sectionId, title, originalFilename?, user })
  → assertCourseStaff
  → sanitize title, next NN under section folder
  → touch empty file NN Title.mp4
  → syncCourseDirectory
  → return { course, section, lecture, filename }
```

Use from:

- existing `initStudioDirectUpload` (refactor, behavior unchanged)
- new `createLiveSession` (live path)

**Acceptance:** Creating a live session inserts a lecture under the chosen course/section with `cleanedName` matching the title, visible in Teaching and the course outline.

### 6.3 Phase L0 — Data model + UI shell (no Stream calls required)

**Status: implemented on branch** (enable with `FEATURE_LIVE_LECTURE=true`).

| Work | Files |
| --- | --- |
| Shared placement helper | `backend/services/studioLectureSlot.js` (used by upload + live) |
| `mediaStatus` allow `live` | `entitlement.js` treats `live` / `processing` as student-visible |
| `LiveSession` model | `backend/models/LiveSession.js` + associations in `models/index.js` |
| Feature flag | `FEATURE_LIVE_LECTURE`, `.env.example` |
| Studio UI | `CourseStudio.jsx`: **Go live** beside upload (same section + title) |
| Player chrome | `VideoPlayer.jsx`: `live-pending` / `live-hls` / `stream-vod` status banner |
| Routes | `POST .../live-sessions`, broadcast/end/cancel; grant modes stubbed for L1 |

**Acceptance:** Teacher can create a “live” lecture slot in the correct course/section/title; students see it listed; broadcast credentials wait for L1 / Stream env.

### 6.4 Phase L1 — Stream Live MVP (core seamless path)

**Status: implemented** (production Stream API + local `STREAM_DEV_MOCK=true` for control-plane verification).

| Step | Implementation |
| --- | --- |
| 1. Stream client | `cloudflareStream.js` — create/get/disable live input, list videos, mint signed tokens (local JWT preferred; `/token` fallback; mock mode) |
| 2. Create session | `POST .../live-sessions` → slot + live_input → returns RTMPS credentials |
| 3. Broadcast panel | Teaching UI shows OBS Server + Stream key; mock has Simulate live |
| 4. Webhooks | `POST /api/webhooks/cloudflare-stream` (+ optional `STREAM_WEBHOOK_SECRET`) |
| 5. Finalize VOD | End class / disconnect → poll recording → **update same Lecture** → `stream-vod` |
| 6. Grant | `live-hls` / `live-pending` / `stream-vod` with `manifestUrl` |
| 7. Player | `hls.js` for Chrome; native HLS on Safari; Live/Replay status banner |

**Ops note:** Cloudflare account must have **Stream enabled** (API currently returns “Cloudflare Stream not enabled” without a Stream subscription). Until then use `STREAM_DEV_MOCK=true` for local QA only — never in production.

**Acceptance (verified locally with mock):**

1. Teacher selects course **Algorithms**, section **Week 3**, title **Binary Search Live**.
2. Go live creates that lecture under Week 3 and returns RTMPS (mock) credentials.
3. Simulate live → grant `live-hls`; End/save → same lecture `ready` + grant `stream-vod`.
4. No second lecture row; title preserved.

### 6.5 Phase L2 — Catalog polish + Path B archive

**Status: implemented** (enable Path B with `STREAM_ARCHIVE_TO_R2=true` + R2 credentials).

| Work | Implementation |
| --- | --- |
| Cancel / failed live cleanup | Cancel deletes empty slot; failed keeps lecture with error; End is idempotent |
| Duration from Stream | Finalize writes `Lecture.duration` + refreshes section/course totals; Teaching shows duration chip |
| Path B archive | `liveSessionArchive.js` — Stream MP4 download → R2 `lectures/{id}/master.mp4` → media-worker HLS; grant stays `stream-vod` until HLS ready |
| Reconnect UX | Disconnect webhook → `ending` for `STREAM_TIMEOUT_SECONDS`, reconnect cancels finalize; End class skips grace |
| Teacher / student chips | Teaching: Live / Saving / Ready + Stream badge; playlist: Live / Saving chips |

### 6.6 Phase L3 — Optional

- Browser WHIP when Stream supports recording + HLS, or MediaRecorder backup upload into the **same** pre-created lecture via existing multipart complete.
- RealtimeKit for small interactive seminars (separate session type).
- livego only for air-gapped Docker self-host profiles.

### 6.7 Frontend UX (Teaching) — mirror upload

Current upload controls: course card → section select → lecture title → file picker.

Add beside them:

```text
[ Section ▾ ]  [ Lecture title ________ ]  [ Choose video ]  [ Go live ]
```

Go live flow:

1. Validate section + title (same rules as upload).
2. `POST /api/studio/courses/:id/live-sessions`.
3. Show broadcast modal: RTMPS URL, stream key, “Waiting for OBS…”, End class.
4. Lecture list row appears immediately with status chip.

Student course UI:

- Outline shows the lecture under the section with Live / Saving… / duration.
- Play route stays `/course/play/:lectureId`.

### 6.8 Test plan

| Case | Expect |
| --- | --- |
| Placement | Live lecture appears under selected section only |
| Title sanitize | `My / Class?` → safe `cleanedName`; matches upload sanitizer |
| Entitlement | Non-enrolled cannot grant when `FEATURE_ENROLLMENT` |
| Owner only | Non-owner teacher cannot start live on another’s course |
| Finalize idempotent | Double webhook does not create a second lecture |
| Cancel before connect | Lecture removed or `failed`; Stream input disabled |
| Player handoff | Same `lectureId` transitions live → processing → stream-vod without navigation |

---

## 7. What not to build

- Do not run livego as the production ingest for the Cloudflare/Railway deployment.
- Do not stream live HLS through Express (same anti-pattern as legacy VOD).
- Do not use WHIP as the only ingest while “store the lecture” is a hard requirement.
- Do not reuse per-viewer `hlsSession.js` (MAX 3) for live classes.
- Do not create the catalog `Lecture` only after recording — that risks wrong course/title and breaks outline UX. **Pre-create the slot like upload/init.**

---

## 8. Decision record

**ADR:** Adopt **Cloudflare Stream Live (RTMPS + automatic recording + signed HLS)** as VIDYA’s live lecture media plane; keep Railway as control plane; keep R2/media-worker as the optional VOD archive path; reject livego for cloud production.

**Catalog rule:** Live sessions **pre-register** a studio `Lecture` via the same course/section/title placement helper as Teaching uploads; the recording **updates that row**, never creates a parallel lecture in another place.

**Success looks like:** Teacher chooses course + section + title → starts OBS with copied RTMPS settings → students watch that lecture live → within about a minute after class ends, **the same titled lecture in that course/section** is available as replay without a manual upload.
