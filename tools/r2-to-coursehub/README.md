# R2 -> CourseHub (Firebase) publisher

One-off tool that publishes teacher-uploaded lectures from Cloudflare R2 into a CourseHub course in
Firebase: videos go to Firebase Storage, lessons and the course go to Firestore, using the same field
names, ids and Storage paths as the CourseHub app so the app plays them without code changes.
Nothing is deleted from R2 or Firebase.

## What gets published

Newest upload per lecture title whose `master.*` exists in R2. Skipped: earlier retries of the same
title, the same video re-uploaded under another title (same subject and identical byte size), the
`Progress Demo` test upload, and masters with no catalog row. Titles that fit neither subject
(for example `demo`) are listed as `unsorted` and not published.

| Section | Rule | `orderIndex` |
|---|---|---|
| `History` | Title starts with a number and `)` (ASCII or Devanagari digits) | the topic number |
| `Economic` | Un-numbered titles with `अर्थ`, `विकास`, `उत्पन्न` or `Part_NN` | continues after History, in upload order |

Lesson ids are `hist_lNN` / `eco_lNN` and never depend on `LIMITS`, so publishing 3 lectures now and
the rest later gives the same ids, paths and order. A missing closing bracket in a title is added.

## What it writes

- Storage: `lectures/{courseId}/{instructorId}/{lessonId}_{timestamp}.mp4` with a download token, so
  the lesson's `videoUrl` plays like the app's own uploads.
- Firestore `courses/{courseId}/lessons/{lessonId}`: courseId, courseStatus, instructorId,
  sectionName, orderIndex, title, summary, videoUrl, sourceType, storagePath, fileName,
  fileSizeBytes, durationMinutes (measured with ffprobe), freePreview (false), createdAt, updatedAt.
- Firestore `courses/{courseId}`: if the course already exists, only `lessonCount`,
  `totalDurationMinutes` and `updatedAt` are updated (its `sections` list is never changed), and new lessons copy the course's status. If it
  does not exist it is created as a `draft` (invisible to students; the app's rules only show
  published courses to non-staff).

## Steps

1. Create `source.json` with `exporter.railway.ts` (a temporary Railway Function). It holds signed R2
   links, so keep it private and delete the function afterwards.
2. Set the environment below, then run:

```bash
npm install
npm run plan       # select lessons, probe durations, write plan.json (no writes to Firebase)
npm run upload     # stream videos into Storage; resumable, skips files already uploaded
npm run firestore  # write lesson docs + course doc for files that are in Storage
npm run verify     # Storage object, token, Firestore doc, and a range request to the video URL
npm run all        # all of the above
npm test
```

## Environment

| Variable | Purpose |
|---|---|
| `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET` | Target project and bucket |
| `FIRESTORE_DATABASE_ID` | Database id if not `(default)` |
| `INSTRUCTOR_ID` | Firebase uid that owns the lessons (the course's instructor) |
| `COURSE_ID` | default `history_economics_teacher_batch`; the live CourseHub course is `eklavya_mpsc_group_c` |
| `COURSE_STATUS` | status for a newly created course: `draft` (default) or `published` |
| `ORDER_OFFSET` | added to every `orderIndex`; use `100` for the live course, whose 100 existing lessons use 1-100 |
| `FREE_PREVIEW` | `true` to match the live course (all its lessons are free previews); default `false` |
| `LIMITS` | e.g. `History=3,Economic=3` to publish only the first N per section |
| `CONCURRENCY` | parallel uploads, default 2 |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | service account JSON (raw or base64), or instead: |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | a signed-in user's OAuth credentials |
| `COURSE_TITLE`, `COURSE_SUBTITLE`, `COURSE_DESCRIPTION`, `SUBJECT_ID`, `SUBJECT_NAME`, `INSTRUCTOR_NAME`, `THUMBNAIL_KEY` | course document values |

Integrity: each upload is crc32c-validated by the Google client while streaming and the final size is
compared with the R2 size.

## Adding the rest of the lectures to the live course

Export a fresh `source.json`, then publish everything not yet in the course (existing lesson ids are
overwritten with identical content, so re-running is safe):

```bash
COURSE_ID=eklavya_mpsc_group_c ORDER_OFFSET=100 FREE_PREVIEW=true npm run all
```

Add `LIMITS=History=10,Economic=10` to publish in smaller steps. The first 6 lessons (`hist_l01`-`03`,
`eco_l01`-`03`) are already in the live course with order 101-103 and 128-130.

## Moving app-uploaded videos from Firebase Storage to R2 (`firebase-to-r2.mjs`)

Lessons uploaded through the app's own Studio screen stream from Firebase Storage, which charges per
download. This script moves one section at a time to R2 and points the lessons at the public R2 URL:

```bash
SECTION="Current Affairs" R2_PUBLIC_BASE=https://pub-xxxx.r2.dev \
SIGNER_URL=https://<signer>.up.railway.app SIGNER_SECRET=... \
COURSE_ID=eklavya_mpsc_group_c npm run fb-plan   # list lessons still on Firebase
...same variables... npm run fb-run              # copy, verify, switch
```

- `signer.railway.ts` is a temporary Railway Function that creates 24-hour upload links (R2 keys
  `lectures/fb_<lessonId>/master.<ext>` only). Delete it afterwards.
- Each file is checked against the MD5 Firebase stores (the R2 ETag of a single PUT is its MD5), the
  size, and a range request; only then is `videoUrl` switched (with an exists precondition).
- The Firebase file is never deleted. Every old link is written to a rollback JSON first.
- Needs the same Google credentials as `publish.mjs` and `FIRESTORE_DATABASE_ID`.

### Lessons whose link was switched to Google Drive but still have a Firebase copy

Some lessons were uploaded through the app (so `storagePath` points at a Firebase object) and later
re-linked to a Google Drive URL. Run the same script with `INCLUDE_DRIVE_LINKED=true`; it copies the
Firebase copy (checking it against the lesson's recorded `fileSizeBytes`) and switches `videoUrl` to R2:

```bash
INCLUDE_DRIVE_LINKED=true SECTION=Maths ... npm run fb-run     # or SECTION="*" for every section
```

Lessons that exist only on Google Drive (no `storagePath`) cannot be moved this way. Drive blocks heavy
downloads with a per-file quota ("Too many users have viewed or downloaded this file recently",
up to 24 hours), so those need either a retry after the quota resets, an owner-side copy
(File > Make a copy, then download the copy), or a re-upload through the teacher portal.

## Warning: do not serve students from `r2.dev`

On 2026-12-17 lessons switched to the public `pub-xxxx.r2.dev` address played fine from servers (every
request answered in about 0.3 s, 40 parallel range requests all succeeded) but the app showed "Unable
to load lecture stream" on a phone on a mobile network. `r2.dev` is a shared test address that some
networks or ISPs block, so it must not be used for students. All lessons were switched back to their
Firebase links (`r2-urls-before-fallback-2026-12-17.json` keeps the R2 URLs). Use a custom domain on
Cloudflare for R2 instead and re-run the switch only after testing on the same networks students use.

## Keeping every lecture in both stores, and choosing where students stream from

- `reconcile.mjs` (read-only): for every published lesson, is the video in Firebase Storage AND R2 with the
  same size? Prints gaps and where students currently stream from. Needs `R2_PUBLIC_BASE`.
- `firebase-to-r2.mjs` with `LINK=false`: copies a section's Firebase videos into R2 and verifies them
  (size, MD5, range request) without touching any lesson link.
- `set-source.mjs status|plan|apply --to r2|firebase [--section X] [--ids a,b] [--limit N]`: switch the
  `videoUrl` of lessons between R2 and Firebase. The target link is verified first, a rollback file is
  written, and only `videoUrl`/`updatedAt` change. Switching to R2 is refused while `R2_PUBLIC_BASE` is
  the shared `*.r2.dev` address (set `ALLOW_R2_DEV=true` for a deliberate test). Switching back to
  Firebase is always allowed, so R2 can be the default and Firebase the instant fallback.

Note: while a course is open in the Studio screen of the app, the app re-publishes lessons marked as
draft inside a published course and recounts the course. Do not use hidden lessons in the live course
for tests; use a separate draft course, and delete it afterwards.
