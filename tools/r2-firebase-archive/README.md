# R2 -> Firebase Storage archive

One-off tool that copies teacher-uploaded **master** videos from Cloudflare R2 to a Firebase
Storage bucket as a backup, and writes a matching Firestore catalog. R2 stays the live store;
nothing is deleted from R2.

## What is copied

The newest upload per lecture title whose `master.*` exists in R2. Skipped: earlier retries of the
same title, the same video re-uploaded under another title (same subject and identical byte size),
test uploads (`Progress Demo`), and masters with no catalog row. HLS renditions are not copied
(they can be rebuilt from the masters).

Lectures are grouped by subject, worked out from the title:

| Subject | Rule |
|---|---|
| `History` | Title starts with a number and `)`, e.g. `5) जमीन सुधारणा` or `१३) …` |
| `Economics` | Un-numbered titles containing `अर्थ`, `विकास`, `उत्पन्न` or `Part_NN` |
| `Unsorted` | Everything else (review these by hand) |

## Layout

Storage (readable in the Firebase console):

```
Teacher Lecture Batch/
  History/01 युरोपियन कंपन्यांचे आगमन.mp4      (topic number from the title)
  Economics/01 मानव विकास (Part_01).mp4        (order of upload)
  Unsorted/01 demo.mp4
```

Each object has custom metadata `lectureId`, `r2Key`, `title`.

Firestore (so an app can list lectures with one query):

```
subjects/{subject}                      name, lectureCount, totalBytes, updatedAt
subjects/{subject}/lectures/{lectureId}
    title, subject, order, topicNumber, storageBucket, storagePath, fileName,
    originalFileName, contentType, sizeBytes, r2Key, sourceStatus, uploadedAt, archivedAt
```

The Firestore database must already exist in the project (Native mode).

## Environment

| Variable | Purpose |
|---|---|
| `STORAGE_*` or `R2_*` | R2 endpoint, bucket and S3 keys (already set on the Railway services) |
| `DATABASE_URL`, `DATABASE_SSL` | Catalog database (read only) |
| `FIREBASE_STORAGE_BUCKET` | e.g. `my-project.firebasestorage.app` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Service account JSON, raw or base64. Alternatively `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` (+ `FIREBASE_PROJECT_ID`) |
| `ARCHIVE_CONCURRENCY` | Parallel files, default 3 |
| `ARCHIVE_PREFIX` | Destination folder, default `Teacher Lecture Batch` |
| `ARCHIVE_FIRESTORE_ROOT` | Firestore root collection, default `subjects` |

The service account needs Storage Object Admin on the bucket and Cloud Datastore User on the project.

## Usage

```bash
npm install
npm run plan      # writes manifest.json, no Firebase access needed
npm run run       # copy files; safe to re-run, already-copied files are skipped
npm run verify    # confirm every manifest item exists with the right size and r2Key
npm run catalog   # write Firestore docs, only for files that verify OK
npm test
```

Integrity: each upload is checksum-validated (crc32c) by the Google client while streaming, and the
final object size is compared to the R2 size. `run`, `verify` and `catalog` exit non-zero on any failure.
