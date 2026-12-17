# R2 -> Firebase Storage archive

One-off tool that copies teacher-uploaded **master** videos from Cloudflare R2 to a Firebase
Storage bucket as a backup. R2 stays the live store; nothing is deleted from R2.

What is copied: the newest upload per lecture title whose `master.*` exists in R2. Earlier retries
of the same title and masters with no catalog row are skipped. HLS renditions are not copied (they
can be rebuilt from the masters).

Destination: `Teacher Lecture Batch/<section>/<original file name>`. Each object carries
`lectureId`, `r2Key` and `title` as custom metadata.

## Environment

| Variable | Purpose |
|---|---|
| `STORAGE_*` or `R2_*` | R2 endpoint, bucket and S3 keys (already set on the Railway services) |
| `DATABASE_URL`, `DATABASE_SSL` | Catalog database (read only) |
| `FIREBASE_STORAGE_BUCKET` | e.g. `my-project.firebasestorage.app` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Service account JSON, raw or base64. Alternatively `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` (+ `FIREBASE_PROJECT_ID`) |
| `ARCHIVE_CONCURRENCY` | Parallel files, default 3 |
| `ARCHIVE_PREFIX` | Destination folder, default `Teacher Lecture Batch` |

Grant the service account only Storage Object Admin on the target bucket.

## Usage

```bash
npm install
npm run plan     # writes manifest.json, no Firebase access needed
npm run run      # copy; safe to re-run, already-copied files are skipped
npm run verify   # confirm every manifest item exists with the right size and r2Key
npm test
```

Integrity: each upload is checksum-validated (crc32c) by the Google client while streaming, and the
final object size is compared to the R2 size. `run` exits non-zero if any file fails.
