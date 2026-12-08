# VIDYA platform architecture, algorithms, and feature roadmap

This document defines a **feature-rich, student- and teacher-friendly** platform design that **extends the existing VIDYA codebase** (Express routes, Sequelize models, React UI) instead of replacing it. It is paired with [production-scaling-cost.md](./production-scaling-cost.md) for video delivery at **2–3k steady / 5k validated** concurrency.

**Design goals**

| Goal | How we achieve it |
| --- | --- |
| Rich for learners | Resume, paths, announcements, search within *their* catalog, reliable mobile playback |
| Empowering for teachers | Scoped studio, publish workflow, class visibility, basic analytics |
| Easy to implement | One **modular monolith**; new tables + middleware + thin services; reuse `TrackingSystem`, studio, player |
| Safe to scale | Entitlements in API; video on CDN; progress batched; Postgres before multi-replica |

---

## 1. Current baseline (what we build on)

VIDYA today is a **folder-synced LMS** with global catalog (no enrollment), roles `user` / `teacher` / `admin`, rich player (HLS, qualities, subtitles, bookmarks), `TrackingSystem` for progress, Course Studio for uploads, and admin scan.

| Strength | Location |
| --- | --- |
| Progress & streaks | `TrackingSystem` in `backend/models/index.js` |
| Playback | `backend/routes/course.js`, `VideoPlayer.jsx` |
| Teacher upload | `backend/routes/studio.js`, `studioController.js` |
| Search | `searchController.js` (LIKE on names) |
| Auth | Session + JWT query token for media (`middleware/owner.js`) |

| Gap | Impact |
| --- | --- |
| No enrollment | Every student sees every course |
| Teacher cannot own courses | No per-class rollout |
| Video through API | Blocks cost and 5k scale |
| `TagsAndBookmark` unique on `(lectureId, type)` without `UserId` | Multi-user bookmark collisions |
| No publish/draft state | Content is live as soon as scanned/uploaded |

The architecture below closes these gaps in **ordered layers** so each layer is shippable alone.

---

## 2. Target system shape (modular monolith)

Keep **one deployable API** on Railway; add **optional worker process** for transcode (same repo, different start command).

```text
┌──────────────────────────────────────────────────────────────────┐
│                        Client layer                                 │
│  Web (React) · Mobile (vidya-app) · PWA                            │
└────────────┬───────────────────────────────┬─────────────────────┘
             │ JSON + cookies / JWT            │ HLS (CDN only)
             ▼                                 ▼
┌────────────────────────────┐       ┌──────────────────────────────┐
│ API modules (Express)       │       │ Cloudflare CDN + R2          │
│ auth · catalog · entitlement│       │ segments + manifests         │
│ playback-grant · progress   │       └──────────────────────────────┘
│ studio · announcements      │
│ search · dashboard          │
└────────────┬───────────────┘
             │
     ┌───────┴───────┐
     ▼               ▼
 PostgreSQL      Job queue table
 (metadata)      → worker (FFmpeg)
```

### Module map (maps to folders you already have)

| Module | Responsibility | Primary files |
| --- | --- | --- |
| **Identity** | Login, roles, sessions, JWT | `routes/auth.js`, `middleware/owner.js` |
| **Entitlement** | Who may see/play which course | *new* `services/entitlement.js`, middleware |
| **Catalog** | Course/section/lecture listing | `routes/course.js`, `home.js`, `search.js` |
| **Playback grant** | Issue short-lived playback credentials | *extend* `course.js` + *new* `playbackGrant.js` |
| **Progress** | Watch time, completion, streaks | `TrackingSystem` → *evolve* to `services/progress.js` |
| **Studio** | Upload, ordering, publish | `studioController.js` + publish fields |
| **Media pipeline** | States: pending → ready | *new* worker + `Lecture` fields |
| **Comms** | Announcements to enrolled students | *new* `routes/announcements.js` |
| **Insights** | Teacher dashboards | *extend* `dashboardController.js` |

**Rule:** List and search endpoints **always** call `Entitlement.filterCourses(userId)` before returning rows. Playback calls `Entitlement.assertCanPlay(userId, lectureId)` before any grant.

---

## 3. Core algorithms

Algorithms are written so they can move from SQLite to Postgres without logic changes.

### 3.1 Entitlement resolution

**Purpose:** Decide catalog visibility and play permission without duplicating checks in every route.

**Inputs:** `userId`, optional `courseId` / `lectureId`  
**Data:**

- `User.role` — `admin` → full access; `teacher` → see courses they teach + enrolled; `user` → enrolled + `visibility = open` courses (optional institute mode).
- `Enrollment(userId, courseId, status)` — `active` | `completed` | `revoked`.
- `Course.visibility` — `open` | `enrolled_only` | `hidden`.
- `CourseInstructor` or new `Course.ownerUserId` for teacher scope.

**Algorithm `canViewCourse(user, course)`:**

```text
IF user.role == admin THEN return true
IF course.visibility == open THEN return true
IF user.role == teacher AND user teaches course THEN return true
IF EXISTS Enrollment(user.id, course.id, status=active) THEN return true
RETURN false
```

**Algorithm `canPlayLecture(user, lecture)`:**

```text
course ← lecture.section.course
IF NOT canViewCourse(user, course) THEN return false
IF lecture.publishStatus != published THEN return false
IF lecture.mediaStatus != ready THEN return false   -- after pipeline ships
IF lecture.scheduledAt != null AND now < scheduledAt THEN return false
RETURN true
```

**Implementation:** `backend/services/entitlement.js` exporting the above; `requireEntitlement` middleware for `/api/course/player`, stream/HLS/grant routes, and studio mutations.

**Default migration:** Existing deployments: set all courses `visibility = open` and auto-create `Enrollment` for all users **or** skip enrollment until admin enables `enrolled_only` per course — preserves today’s behavior.

---

### 3.2 Playback grant (CDN-safe, JWT-aligned)

**Purpose:** Student gets seamless play; API never streams bytes at scale.

**Inputs:** authenticated `user`, `lectureId`, client `profile` (optional)  
**Outputs:** `playbackSession` JSON consumed by `VideoPlayer.jsx`.

```text
ASSERT canPlayLecture(user, lecture)

IF lecture.usesObjectStorage THEN
  manifestUrl ← SignedUrlCDN(lecture.hlsManifestKey, TTL=15min, bind=userId)
  RETURN {
    mode: "hls-cdn",
    manifestUrl,
    expiresAt,
    qualities: lecture.qualityMetadata,  -- static from transcode
    tokenPolicy: "cdn-signed"
  }
ELSE
  -- legacy local file (pilot)
  playbackToken ← JWT({ sub: user.id, lid: lectureId, exp: now+15m })
  RETURN { mode: "hls-api" | "direct", ... existing paths ..., token: playbackToken }
```

**Client contract (easy migration):**

1. `GET /api/course/qualities/:lectureId` — unchanged metadata.
2. **New** `POST /api/course/playback/grant` — returns `manifestUrl` or legacy URLs + token.
3. Player prefers `grant` response; falls back to current URL construction if `mode` absent.

**Security invariants:**

- Never embed bucket secrets in JWT.
- Bind signature to `userId` + `lectureId` where provider supports it.
- Manifest TTL **≤ 15 minutes**; refresh on 401 from CDN with silent re-grant.

---

### 3.3 Media pipeline state machine

**Purpose:** Teachers upload 1–3 GB files; students only see **ready** HLS on CDN.

States on `Lecture`:

| Field | Values |
| --- | --- |
| `publishStatus` | `draft` \| `published` \| `archived` |
| `mediaStatus` | `missing` \| `uploading` \| `pending` \| `processing` \| `ready` \| `failed` |
| `processingError` | nullable string (staff-visible) |

**Transitions:**

```text
upload_initiated → mediaStatus = uploading
upload_complete  → mediaStatus = pending, enqueue(jobId)
worker_start     → mediaStatus = processing
worker_success   → mediaStatus = ready, write hlsManifestKey, qualityMetadata
worker_fail      → mediaStatus = failed, processingError set
teacher_publish  → publishStatus = published (only if mediaStatus == ready OR type != video)
```

**Worker job algorithm (idempotent):**

```text
job ← dequeue OR claim row WHERE mediaStatus = pending LIMIT 1
master ← download/read from object storage key
renditions ← FFmpegLadder(master, policy = 360p|480p|720p)
FOR EACH file IN renditions:
  PUT object storage
playlist ← validateAllSegmentsExist()
IF valid THEN UPDATE lecture SET ready ELSE failed
```

Reuse: `transcode.js`, `streamPrepare.js`; replace per-viewer `hlsSession.js` for new content.

---

### 3.4 Progress aggregation and course completion

**Today:** `TrackingSystem.updateWatchTime` increments daily total, lecture position, resume pointer on course progress.

**Problems at scale:** One DB write per client heartbeat (every ~20s × 5k users).

**Algorithm `recordProgress(userId, lectureId, courseId, deltaSeconds, positionSeconds)`:**

```text
-- Client sends at most every 20s; server coalesces
UPSERT ProgressBuffer(userId, lectureId) SET pendingSeconds += deltaSeconds, lastPosition = positionSeconds

-- Flush job every 60s OR when buffer.pendingSeconds >= 60:
FOR EACH buffer row:
  apply same logic as current updateWatchTime (DailyWatch, LectureProgress, CourseProgress)
  DELETE buffer row
```

**Course completion percentage:**

```text
totalDur ← SUM(lecture.duration WHERE lecture.section.courseId = C AND published)
watchedDur ← SUM(
  MIN(lecture.duration, lectureProgress.progress)
  FOR each published video lecture
)
percent ← watchedDur / totalDur
UPDATE CourseProgress SET progress = percent
hasCompleted ← percent >= completionThreshold (default 0.95)
```

Expose on `IndividualCourses.jsx` and teacher analytics.

**Easy first step:** Keep synchronous `updateWatchTime` but add **rate limit** `1 write / 15s / (user, lecture)` before introducing buffer table.

---

### 3.5 Continue watching ranking

**Purpose:** Home feed orders “Continue watching” by relevance, not arbitrary DB order.

**Algorithm `rankResumeItems(userId, limit)`:**

```text
items ← CourseProgress WHERE userId AND NOT hasCompleted AND LectureId IS NOT NULL
FOR EACH item:
  lecture ← resolve LectureId
  score ←
    0.5 * recency(lastWatchAt) +
    0.3 * (1 - lectureProgress.progress/lecture.duration) +
    0.2 * pinBoost(course == user.featuredCourse)
SORT score DESC
RETURN top limit
```

Add `lastWatchAt` on `LectureProgress` (single column migration). Reuse in `home.js` instead of raw `CourseProgress` list.

---

### 3.6 Search with entitlement filter

**Today:** `advancedSearch` queries all matching entities.

**Algorithm `search(user, query, limit)`:**

```text
raw ← advancedSearch(query, limit * 3)   -- over-fetch
visibleCourseIds ← Entitlement.listVisibleCourseIds(user)
FILTER raw.courses, sections, lectures TO those in visibleCourseIds
TRIM to limit
```

**Phase 2:** Add `Course.description` + optional `Lecture.searchText` (subtitle excerpt) to `Op.or` clause — still no Elasticsearch required for v1.

---

### 3.7 Teacher publish workflow

**Purpose:** Draft uploads, review, then release to class.

```text
teacher creates course OR assigned course
upload lectures → draft + pending/processing
WHEN mediaStatus == ready:
  teacher sets publishStatus = published
  optional: set scheduledAt for drip
IF course.visibility == enrolled_only:
  only enrolled students see in catalog
admin can override any step
```

**Studio API additions (thin):**

- `PATCH /api/studio/lectures/:id` — `publishStatus`, `scheduledAt`, `order`
- `POST /api/studio/lectures/:id/retry-processing` — `failed` → `pending`

UI: extend `CourseStudio.jsx` with status chips and Publish button.

---

### 3.8 Announcements (high value, low complexity)

**Table `Announcement`:** `courseId`, `authorUserId`, `title`, `body`, `createdAt`, `pinnedUntil`

**Algorithm `feedForStudent(userId)`:**

```text
courseIds ← visible enrolled courses
RETURN Announcement WHERE courseId IN courseIds ORDER BY pinnedUntil DESC, createdAt DESC LIMIT 50
```

Surface on **Home** above continue watching. Teachers post from Studio tab.

No push notifications in v1 — in-app feed only (mobile polls `/api/announcements` on open).

---

### 3.9 Teacher insights (actionable, not vanity)

**Metrics per course (cached 5 min):**

| Metric | Algorithm |
| --- | --- |
| Active learners (7d) | COUNT DISTINCT userId with LectureProgress watch in 7d |
| Avg progress | AVG(CourseProgress.progress) |
| Stuck lectures | lectures WHERE median(progress)/duration < 0.1 AND > 20% students started |
| Drop-off timestamp | histogram of last `progress` seconds on top 3 lectures |

Endpoint: `GET /api/studio/courses/:id/insights` — `isStaff` + teacher owns course.

---

## 4. Student feature catalog (prioritized)

| Feature | Student value | Complexity | Depends on |
| --- | --- | --- | --- |
| Seamless HLS via CDN | No buffering at class scale | Medium | Media pipeline + grant |
| Resume + continue watching ranking | Pick up instantly | Low | `lastWatchAt` column |
| Enrolled catalog / batches | See only their classes | Medium | Enrollment table |
| Course announcements | Know schedule changes | Low | Announcements |
| Completion % on course card | Motivation | Low | Completion algorithm |
| In-player bookmarks (fix multi-user) | Personal notes | Low | Fix unique index |
| Search within my courses | Find lecture fast | Low | Entitlement filter |
| Scheduled lecture unlock | Drip syllabus | Low | `scheduledAt` |
| Download PDF attachments | Offline reading | Done | `FileRenderer` |
| Optional data-saver default | Save mobile data | Low | `User.defvideo` + ladder policy |

**Out of scope for “easy implement” v1:** quizzes, forums, certificates, payments. **Live classes** are designed separately in [live-lecture-architecture.md](./live-lecture-architecture.md) (Cloudflare Stream Live; not livego on Railway).

---

## 5. Teacher feature catalog (prioritized)

| Feature | Teacher value | Complexity | Depends on |
| --- | --- | --- | --- |
| Course assignment (`ownerUserId`) | Own their classes | Low | Course column + middleware |
| Draft / publish | Safe edits | Low | `publishStatus` |
| Upload → auto HLS | Mobile-ready without thinking | Medium | Worker |
| Processing status + retry | Fix failures | Low | Pipeline states |
| Post announcements | Reach class | Low | Announcements |
| Reorder sections/lectures | Syllabus control | Partial exists | Studio PATCH |
| Class insights | See who is stuck | Medium | Insights endpoint |
| Enroll students (CSV / code) | Batch onboarding | Medium | Enrollment admin UI |
| Subtitle upload | Accessibility | Done | Studio + sidecar |

**Delegated admin:** Teachers do not get user promote or global scan; admins keep `Admin.jsx`.

---

## 6. Data model extensions (minimal)

Add only what algorithms require. Use Sequelize migrations when on Postgres; until then, align with existing `syncdb` column adds in `index.js` pattern.

```text
Enrollment
  id, userId, courseId, status, enrolledAt, unique(userId, courseId)

Course (extend)
  visibility, ownerUserId, completionThreshold

Lecture (extend)
  publishStatus, mediaStatus, storageProvider, objectKey,
  hlsManifestKey, qualityMetadata (JSON), scheduledAt,
  processingError, lastWatchAt NOT here — on LectureProgress

LectureProgress (extend)
  lastWatchAt

Announcement
  id, courseId, authorUserId, title, body, createdAt, pinnedUntil

ProgressBuffer (optional, scale)
  userId, lectureId, pendingSeconds, lastPosition, updatedAt

MediaJob (optional)
  id, lectureId, status, attempts, lockedAt
```

**Fix (ship early):** `TagsAndBookmark` unique index → `(UserId, lectureId, type)`.

---

## 7. API surface (additive)

New routes mount in `backend/index.js` — same style as existing modules.

| Method | Path | Role |
| --- | --- | --- |
| POST | `/api/course/playback/grant` | Student |
| GET | `/api/enrollments/me` | Student |
| POST | `/api/admin/enrollments` | Admin |
| POST | `/api/admin/enrollments/bulk` | Admin |
| GET | `/api/announcements` | Student |
| POST | `/api/studio/courses/:id/announcements` | Teacher |
| GET | `/api/studio/courses/:id/insights` | Teacher |
| PATCH | `/api/studio/lectures/:id` | Teacher |
| POST | `/api/studio/uploads/init` | Teacher |
| POST | `/api/studio/uploads/complete` | Teacher |

Existing course list routes gain **entitlement filter** internally — no new student-facing URL required.

---

## 8. Frontend touchpoints (small, focused)

| Area | Change |
| --- | --- |
| `VideoPlayer.jsx` | Call `playback/grant`; handle `hls-cdn` mode |
| `Home.jsx` | Announcements strip + ranked continue watching |
| `IndividualCourses.jsx` | Completion bar; locked scheduled lectures |
| `CourseStudio.jsx` | Draft/publish, processing badge, announcements |
| `Settings.jsx` | Teacher: enrollments read-only or code display |
| `AuthContext` | Optional: refresh playback grant on expiry |

Use existing Toast/Loader patterns — no new design system.

---

## 9. Implementation phases (easy → rich)

Each phase is releasable; later phases assume earlier ones.

### Phase 0 — Correctness (1–2 PRs)

- Fix `TagsAndBookmark` uniqueness per user.
- Align `DailyWatch.UserId` type with UUID.
- Add `Entitlement` with `visibility = open` default (no behavior change).
- Document env `FEATURE_ENROLLMENT=false` until Phase 1.

### Phase 1 — Classes without CDN change

- `Enrollment` + admin enroll UI + filter catalog/search/home.
- `Course.visibility`, `ownerUserId`, teacher scope on studio.
- `publishStatus` + `scheduledAt`; hide non-published from students.
- Announcements feed.

### Phase 2 — Playback grant + object storage

- As in [production-scaling-cost.md](./production-scaling-cost.md) Phase A–C.
- Wire `VideoPlayer` to grant API.
- Legacy lectures: dual-read local path.

### Phase 3 — Worker HLS + insights

- Media pipeline state machine.
- Teacher insights endpoint.
- Course completion percentage.

### Phase 4 — Scale path

- Postgres migration.
- `ProgressBuffer` flush + rate limits.
- Load test per [load-testing-5k.md](./load-testing-5k.md).

```text
Phase 0 ──► Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 4
  fix          classes      CDN         worker       5k proof
```

---

## 10. Quality and cost defaults (student experience)

These defaults protect **seamless playback** and **low cost** together:

| Knob | Default | Rationale |
| --- | --- | --- |
| HLS ladder | 360 / 480 / 720 | Edu content; mobile India networks |
| CDN segment cache | 1 year, immutable URLs | 90%+ hit ratio at 3k–5k |
| Grant TTL | 15 min | Security vs re-auth churn |
| Progress flush | 20s client / 60s server | 5k-friendly DB load |
| Completion threshold | 95% duration weighted | Fair for long lectures |
| `enrolled_only` | Per course opt-in | Institute mode without breaking open catalog |

---

## 11. Testing alignment

| Phase | Tests |
| --- | --- |
| Entitlement | Unit tests on `canViewCourse` / `canPlayLecture` matrices |
| Grant | Integration: enrolled yes/no, draft lecture 403 |
| Pipeline | Worker fixture: short MP4 → ready HLS keys |
| Scale | [load-testing-5k.md](./load-testing-5k.md) L0–L6 |

---

## 12. Related documents

| Doc | Topic |
| --- | --- |
| [production-scaling-cost.md](./production-scaling-cost.md) | R2, CDN, worker, cost |
| [load-testing-5k.md](./load-testing-5k.md) | Concurrency validation |
| [README.md](./README.md) | Index in `docs/` |

---

*Platform architecture for DEXTIFY VIDYA — extends v1.1 monolith, targets institute-scale streaming and classroom features without a rewrite.*