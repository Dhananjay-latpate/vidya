# Live lecture architecture (VIDYA)

**Status:** Architecture decision — recommended approach for live classes + automatic lecture storage.  
**Date:** 2026-12-06 (Asia/Calcutta)  
**Related:** [platform-architecture-and-algorithms.md](./platform-architecture-and-algorithms.md), [cloudflare-r2-railway.md](./cloudflare-r2-railway.md), [production-scaling-cost.md](./production-scaling-cost.md)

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

### 4.4 Control-plane lifecycle

New entity **`LiveSession`** (do not overload `Lecture.scheduledAt`, which is drip unlock only):

| Field | Purpose |
| --- | --- |
| `id`, `courseId`, `sectionId?`, `hostUserId` | Scope + ownership |
| `title`, `scheduledStartAt` | Catalog / announcements |
| `status` | `scheduled` → `waiting` → `live` → `ending` → `processing_vod` → `ready` \| `failed` |
| `streamLiveInputId` | Cloudflare Live Input UID |
| `streamVideoId` | Active / resulting Stream video UID |
| `lectureId` | Linked catalog lecture once VOD ready |
| `playbackProvider` | `stream` \| `r2` |

**State machine**

```text
teacher creates session
  → API creates Stream live_input (recording.mode = automatic, requireSignedURLs = true)
  → status = waiting; return RTMPS url + stream key ONLY to host

encoder connects
  → webhook live_input.connected → status = live
  → students can grant live playback (input id or live video id)

encoder disconnects (timeoutSeconds handles flaps)
  → webhook live_input.disconnected → status = processing_vod

Stream video state → ready (~60s)
  → create/update Lecture (publishStatus per teacher preference)
  → status = ready; player grant switches to VOD mode
```

### 4.5 API surface (additive)

| Method | Path | Role |
| --- | --- | --- |
| `POST` | `/api/studio/courses/:id/live-sessions` | Teacher creates session + Stream input |
| `GET` | `/api/studio/live-sessions/:id/broadcast` | Host-only RTMPS/SRT credentials |
| `POST` | `/api/studio/live-sessions/:id/end` | Disable input (`enabled: false`) |
| `GET` | `/api/course/live-sessions/:id` | Student session metadata |
| `POST` | `/api/course/playback/grant` | Extend: `mode: live-hls` \| `stream-vod` |
| `POST` | `/api/webhooks/cloudflare-stream` | Connected / disconnected (+ VOD ready polling or event subscriptions) |

Reuse `Entitlement.assertCanPlay` / course ownership checks before any grant or credential.

### 4.6 Playback grant modes

Extend `playbackGrant.js` / `VideoPlayer.jsx`:

| Mode | When | Client |
| --- | --- | --- |
| `live-hls` | Session `live` | Signed Stream HLS manifest (Live Input or live video id) |
| `stream-vod` | Recording ready on Stream | Signed Stream HLS for that video UID |
| existing `hls-cdn` / `hls-api` | Path B after R2 pack | Unchanged |

Seamless UX rules:

1. Same player shell for live and VOD (badge: Live / Processing / Replay).
2. On disconnect, show “Saving lecture…”; poll grant until `stream-vod` or R2 ready (≤ ~90s typical).
3. Auto-reload into replay without navigating away.
4. Prefer `hls.js` (or equivalent) for non-Safari live ABR; Safari can keep native HLS.
5. Never put Stream keys or WHIP secrets in student responses.

### 4.7 Storage policy

| Asset | Store where | Why |
| --- | --- | --- |
| Live bytes | Stream edge only | No Railway egress |
| Immediate replay | Stream video UID on `Lecture` | Ready in ~60s |
| Long-term institute archive (optional) | R2 via MP4 download + existing worker | One catalog with current CDN/grant path |
| Metadata / entitlement | Postgres/SQLite | Existing models |

Billing awareness (Stream): recorded minutes + delivered minutes; all Stream Live videos with `recording.mode=automatic` are recorded. Cap session length and `deleteRecordingAfterDays` when appropriate.

### 4.8 Security

- Host credentials: short-lived UI fetch; rotate keys on leak (`rotate_keys`).
- Student playback: `requireSignedURLs: true`; bind grants to entitled `userId` + TTL (align with 15‑minute VOD grant).
- Webhook endpoint: verify Cloudflare notification authenticity; idempotent status updates.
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

## 6. Implementation phases

### Phase L0 — Skeleton (no Stream billing required to code)

- `LiveSession` model + studio UI “Schedule live class”
- Grant stub modes; player Live / Processing / Replay chrome
- Docs + feature flag `FEATURE_LIVE_LECTURE`

### Phase L1 — Stream Live MVP (seamless core)

- Create live inputs via Stream API; host broadcast panel (OBS settings)
- Student live HLS via signed grant
- Webhooks → status; recording → `Lecture` with `stream-vod`
- Announcement: “Class is live”

### Phase L2 — Polish

- DVR / catch-up if needed; reconnect UX; low-latency HLS flag for labs that need it
- Optional Path B: MP4 → R2 → existing media-worker
- Teacher insights: live attendance count (if exposed) + replay views

### Phase L3 — Optional tracks

- Browser WHIP when recording is supported, or dual-path MediaRecorder archive
- RealtimeKit for small interactive seminars
- livego profile **only** for fully offline Docker self-host builds (not Railway cloud)

---

## 7. What not to build

- Do not run livego as the production ingest for the Cloudflare/Railway deployment.
- Do not stream live HLS through Express (same anti-pattern as legacy VOD).
- Do not use WHIP as the only ingest while “store the lecture” is a hard requirement.
- Do not reuse per-viewer `hlsSession.js` (MAX 3) for live classes.

---

## 8. Decision record

**ADR:** Adopt **Cloudflare Stream Live (RTMPS + automatic recording + signed HLS)** as VIDYA’s live lecture media plane; keep Railway as control plane; keep R2/media-worker as the VOD archive path; reject livego for cloud production.

**Success looks like:** Teacher starts OBS with one click-copy of RTMPS settings → students open the course and watch with the same player → within about a minute after class ends, the recording appears as a normal lecture in the course without a manual upload.
