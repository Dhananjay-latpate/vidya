# Cloudflare R2 + Railway (VIDYA)

This project uses **S3-compatible** access to **Cloudflare R2**. Railway runs the API; R2 holds masters and HLS objects; optional Cloudflare CDN sits in front for scale.

## Bucket provisioned

| Item | Value |
| --- | --- |
| Cloudflare account | `Dlatpate3@gmail.com's Account` |
| Account ID | `5f1f9ca13066f80636e2a411596e9552` |
| Bucket | `vidya-lectures` (APAC) |
| S3 API endpoint | `https://5f1f9ca13066f80636e2a411596e9552.r2.cloudflarestorage.com` |
| Public `r2.dev` (optional) | `https://pub-6cb3c6615db745488af6bf52c35f9dd0.r2.dev` |

**Private lectures:** keep playback on **signed URLs** from `/api/course/playback/grant`. Do not rely on a public bucket for paid content. Attach a **custom domain** with Cloudflare access rules when you move to production CDN.

---

## 1. Create R2 API token (Cloudflare dashboard)

1. Open [Cloudflare R2](https://dash.cloudflare.com/) → **Manage R2 API tokens**.
2. Create token with **Object Read & Write** for bucket `vidya-lectures` (or Admin Read & Write for that bucket).
3. Copy **Access Key ID** and **Secret Access Key** once (shown only at creation).

---

## 2. Railway variables (`vidya` service)

Non-secret values are set automatically when this doc is applied via ops:

| Variable | Value |
| --- | --- |
| `STORAGE_PROVIDER` | `s3` |
| `STORAGE_ENDPOINT` | `https://5f1f9ca13066f80636e2a411596e9552.r2.cloudflarestorage.com` |
| `STORAGE_BUCKET` | `vidya-lectures` |
| `STORAGE_REGION` | `auto` |
| `R2_ENDPOINT` | same as `STORAGE_ENDPOINT` |
| `R2_BUCKET` | `vidya-lectures` |
| `R2_REGION` | `auto` |
| `R2_ACCOUNT_ID` | `5f1f9ca13066f80636e2a411596e9552` |

**You must set secrets in Railway (Variables tab):**

| Variable | Source |
| --- | --- |
| `STORAGE_ACCESS_KEY_ID` | R2 token Access Key ID |
| `STORAGE_SECRET_ACCESS_KEY` | R2 token Secret |
| or legacy `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | same values (app accepts either) |

If these still point at the old **Railway** `vidya-lectures` bucket (`storageapi.dev`), replace them with the **Cloudflare** token above.

Optional:

| Variable | Purpose |
| --- | --- |
| `STORAGE_CDN_BASE_URL` | Optional: `https://pub-….r2.dev` (public bucket) or custom CDN domain. If unset, HLS plays via `/api/course/playback/hls/…` (works with **private** R2). |
| `MEDIA_WORKER_INTERVAL_MS` | Worker poll interval (default `30000`) |
| `MEDIA_WORKER_INLINE` | `true` on the main `vidya` service to process `pending` lectures in-process (no second service) |

---

## 3. Media worker

**Production:** use a **second Railway service** with `VIDYA_PROCESS=media-worker` and `MEDIA_WORKER_INLINE=false` on the API — see [railway-dedicated-media-worker.md](./railway-dedicated-media-worker.md).

**Local / one-off:**

```bash
npm run worker:media -w backend
```

Use the **same** storage env vars; with R2-backed lectures the worker does not need the lecture volume.

Flow: Studio upload → lecture `pending` → worker → master + HLS under `lectures/{id}/hls/` → `hlsManifestKey` set → player uses `playback/grant`.

### Teacher upload progress (mobile-friendly)

After you pick a video in **Settings → Teaching**, a **Video uploads** panel stays fixed at the bottom of the app:

1. **Upload %** while the file is sent to Railway.
2. **Encoding / cloud processing** while `mediaStatus` is `pending` or `processing` (polled via `GET /api/studio/lectures/:id/status`).
3. **Ready for students** when `mediaStatus` is `ready`.

You can leave Teaching or browse elsewhere in VIDYA while the panel updates. Stay in the app until upload reaches 100% (iOS may pause background transfers).

### PIN upload link (standalone teacher portal)

Teachers use the **separate** app in [`teacher-portal/`](../teacher-portal/) — not the main VIDYA UI.

1. Deploy `teacher-portal` as a **second Railway service** (Root Directory `teacher-portal`). Set `VIDYA_API_URL` to the main app HTTPS origin.
2. On the main VIDYA service set `TEACHER_PORTAL_BASE_URL` to the portal’s public HTTPS origin.
3. Add the **portal origin** to R2 CORS `AllowedOrigins` (in addition to the main app).
4. In **Settings → Teaching**, create a PIN upload link (batch label e.g. `Economics Batch`). Copy **URL + 6-digit PIN** (PIN shown once).
5. Teacher opens the portal link → enters PIN → **one upload window**: select **section**, enter **topic title**, choose **multiple videos**, upload straight to R2.

Staff can **revoke** a link anytime. Wrong PINs are rate-limited; links expire (default 30 days from Teaching).

API (proxied by the portal): `GET /api/upload-gate/:token` → `POST …/unlock` → `POST …/lectures/upload/init|complete`.

---

## 4. Verify connectivity

After deploy with keys set:

```bash
curl -b cookies.txt https://<your-app>/api/admin/storage/health
```

(Admin session required.) Expect `{ "ok": true, "bucket": "vidya-lectures" }`.

### Direct teacher upload (multipart to R2)

When storage is configured, Teaching uploads send file bytes **straight to R2** (not through Railway).

**Required — R2 CORS** (bucket `vidya-lectures` → Settings → CORS policy):

```json
[
  {
    "AllowedOrigins": ["https://YOUR-RAILWAY-DOMAIN.up.railway.app"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Use your live VIDYA URL as the origin (e.g. from Railway → service → Public domain). Without CORS, part uploads fail in the mobile browser.

API flow: `POST /api/studio/courses/:id/lectures/upload/init` → browser `PUT` each presigned part → `POST …/upload/complete` → worker encodes HLS.

### Legacy lectures on Railway disk

Older lectures (no `hlsManifestKey`) still use **legacy-api** playback. In **Teaching**, **Migrate to cloud** (per lecture or batch on the course) queues the same worker: upload master → HLS on R2.

After cloud playback is verified, set `STORAGE_DELETE_LOCAL_MASTER=true` on Railway to remove local masters once HLS is ready (frees volume; catalog rows remain).

---

## 5. Custom domain (recommended before 5k load)

1. R2 → `vidya-lectures` → **Custom Domains** → e.g. `video.yourdomain.com`.
2. Cloudflare **Cache Rules**: long TTL on `*.ts`; shorter or signed flow on `*.m3u8`.
3. Set `STORAGE_CDN_BASE_URL=https://video.yourdomain.com` on Railway (optional — private buckets can play without CDN using the API HLS gateway).

**Private bucket (recommended):** leave `STORAGE_CDN_BASE_URL` empty. The player uses `POST /api/course/playback/grant` → `mode: hls-api` → manifests/segments under `/api/course/playback/hls/:lectureId/…`.

**Public `r2.dev` (quick test only):** set `STORAGE_CDN_BASE_URL` to your bucket’s public hostname; grant returns `mode: hls-cdn`.

See [production-scaling-cost.md](./production-scaling-cost.md) and [load-testing-5k.md](./load-testing-5k.md).