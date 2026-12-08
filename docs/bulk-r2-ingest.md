# Bulk pen-drive → R2 ingest (VIDYA)

Use this when you have **many GB** of lecture videos on a USB drive / local disk and the Teaching UI upload is too slow or fragile.

The CLI runs **on your machine**, uploads masters **directly to Cloudflare R2**, and registers each file through the same studio catalog + media pipeline the app already uses.

## Pipeline

```text
Pen drive folder
    ↓  (this CLI)
POST /api/studio/courses/:id/lectures/ingest/start
    → creates Lecture row + objectKey lectures/{id}/master.ext
    ↓
Multipart upload from your PC → R2 (STORAGE_* credentials)
    ↓
Optional local HLS (--mode full)
    ↓
POST …/lectures/ingest/finish
    → mediaStatus pending  (Railway media worker encodes)
    → or mediaStatus ready (if --mode full)
```

Playback still uses `/api/course/playback/grant` like normal Teaching uploads.

Videos already on **Google Drive** (share links): use [drive-r2-ingest.md](./drive-r2-ingest.md) (`npm run ingest:drive`) — same R2/studio finish path.

## Modes

| Mode | What happens | When to use |
| --- | --- | --- |
| `full` (**recommended for ~60GB**) | Upload master + encode HLS on your PC + mark `ready` | Large batches; avoids Railway re-downloading every master |
| `master` | Upload master only → `pending` → Railway media worker encodes | Small batches / testing |

## Prerequisites

1. Node 20+ and this repo checked out on your laptop.
2. Course already created in **Teaching** (note its `courseId`).
3. Same R2 env vars as Railway on your machine:

```bash
export STORAGE_PROVIDER=s3
export STORAGE_ENDPOINT=https://<accountid>.r2.cloudflarestorage.com
export STORAGE_BUCKET=vidya-lectures
export STORAGE_REGION=auto
export STORAGE_ACCESS_KEY_ID=...
export STORAGE_SECRET_ACCESS_KEY=...
```

4. Teacher/admin login for the live app:

```bash
export VIDYA_USERNAME=your-admin
export VIDYA_PASSWORD='...'
```

## Run

```bash
# Dry-run: list files only
npm run ingest:bulk -w backend -- \
  --api-url https://YOUR-APP.up.railway.app \
  --course-id COURSE_UUID \
  --source /Volumes/PENDRIVE/MedicalLectures \
  --dry-run

# Recommended for large USB dumps
npm run ingest:bulk -w backend -- \
  --api-url https://YOUR-APP.up.railway.app \
  --course-id COURSE_UUID \
  --source /Volumes/PENDRIVE/MedicalLectures \
  --mode full \
  --map-subfolders
```

### Useful flags

| Flag | Purpose |
| --- | --- |
| `--section-id` | Put all files into one existing section |
| `--map-subfolders` | First-level folders become sections (created if missing) |
| `--state path.json` | Resume file (default: `<source>/.vidya-ingest-state.json`) |
| `--limit 2` | Ingest only the first N videos (smoke test) |
| `--part-size` | Multipart chunk size (default 16MB) |

Interrupted runs are safe to re-run: completed relative paths in the state file are skipped.

## Folder layout examples

**Flat (one section):**

```text
/Volumes/PENDRIVE/course/
  01 Intro.mp4
  02 Heart.mp4
```

```bash
--section-id SECTION_UUID --mode full
```

**By section folders:**

```text
/Volumes/PENDRIVE/course/
  Cardiology/01 Heart.mp4
  Pathology/01 Inflammation.mp4
```

```bash
--map-subfolders --mode full
```

## Smoke test before 60GB

```bash
npm run ingest:bulk -w backend -- \
  --api-url https://YOUR-APP.up.railway.app \
  --course-id COURSE_UUID \
  --source /Volumes/PENDRIVE/course \
  --mode full \
  --limit 1
```

Confirm the lecture shows **Ready** in Teaching and plays for a student, then remove `--limit` for the rest.

## API (for other clients)

- `POST /api/studio/courses/:courseId/lectures/ingest/start`  
  Body: `{ sectionId?, title, originalFilename, fileSize? }`  
  → `{ lectureId, objectKey, contentType }`

- `POST /api/studio/courses/:courseId/lectures/ingest/finish`  
  Body: `{ lectureId, objectKey, mode: "master"|"ready", hlsManifestKey?, qualityMetadata?, duration? }`

Staff JWT (`POST /api/auth/token`) or session required.
