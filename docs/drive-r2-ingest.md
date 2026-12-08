# Google Drive → R2 ingest (VIDYA)

Convert lecture videos that already live on **Google Drive share links** into VIDYA’s Cloudflare R2 storage and studio catalog — without uploading through the browser.

This uses the same pipeline as [bulk-r2-ingest.md](./bulk-r2-ingest.md):

```text
Drive share link(s)
    ↓  download on your machine (public confirm flow or Drive API)
Local temp file
    ↓  POST …/lectures/ingest/start
Multipart upload → R2 lectures/{id}/master.ext
    ↓  optional local HLS (--mode full)
POST …/lectures/ingest/finish → pending | ready
```

## Why not the browser?

Drive lectures are often **hundreds of MB** (your sample `Human Diseases.mp4` is ~643MB). Anonymous Drive download hits a **virus-scan warning** page for large files. The CLI handles that confirm step (or uses the Drive API) and then uploads into the same `objectKey` / `mediaStatus` model Teaching already uses.

## Quick start (public “Anyone with the link” files)

1. Create/select the course in Teaching; copy `courseId`.
2. On your laptop, set Railway’s R2 env vars + teacher login.
3. Run one link:

```bash
npm run ingest:drive -w backend -- \
  --api-url https://YOUR-APP.up.railway.app \
  --course-id COURSE_UUID \
  --url 'https://drive.google.com/file/d/1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt/view?usp=sharing' \
  --mode full \
  --section-id SECTION_UUID
```

`--mode full` encodes HLS on your machine and marks the lecture **ready** (recommended).  
`--mode master` only uploads the master and queues the Railway media worker.

## Batch of links

Create `drive-links.txt`:

```text
# title|url  OR plain url
Human Diseases|https://drive.google.com/file/d/1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt/view?usp=sharing
https://drive.google.com/file/d/ANOTHER_FILE_ID/view
```

```bash
npm run ingest:drive -w backend -- \
  --api-url https://YOUR-APP.up.railway.app \
  --course-id COURSE_UUID \
  --links ./drive-links.txt \
  --mode full \
  --section-id SECTION_UUID
```

Resume is automatic via `.vidya-drive-ingest-state.json` under the work dir.

## Private Drive files

Public share download is not enough when the file is restricted. Use a **Google service account**:

1. Create a GCP service account with Drive read access (or use an existing one).
2. Download the JSON key.
3. Share each Drive file/folder with the service account email (`…@….iam.gserviceaccount.com`) as **Viewer**.
4. Export credentials before running the CLI:

```bash
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json
# or: export GOOGLE_SERVICE_ACCOUNT_JSON="$(cat sa.json)"
```

The CLI prefers the Drive API when credentials are present, and falls back to the public confirm flow if API access fails and the link is shared.

## Required env

| Var | Purpose |
| --- | --- |
| `STORAGE_*` / `R2_*` | Same R2 credentials as Railway |
| `VIDYA_USERNAME` / `VIDYA_PASSWORD` | Teacher or admin |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional service account for private files |

## Relation to pen-drive ingest

| Source | Command |
| --- | --- |
| USB / local folder | `npm run ingest:bulk -w backend` |
| Google Drive links | `npm run ingest:drive -w backend` |

Both call `ingest/start` → R2 upload → `ingest/finish`.
