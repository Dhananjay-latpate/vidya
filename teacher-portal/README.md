# Teacher upload portal (standalone)

A **separate** one-page app for teachers. It is not part of the main VIDYA UI.

Flow:

1. Open the shared link (needs the 6-digit PIN).
2. After unlock, **one upload window**: choose **section**, enter **topic title**, select **one or many videos**, upload.
3. Video bytes go **directly to Cloudflare R2** (presigned multipart). The main API only starts/finishes the upload and registers the lecture.

## Deploy (Railway — second service)

1. In the same Railway project, **New → GitHub Repo** (this repo).
2. Set **Root Directory** to `teacher-portal`.
3. Use the Dockerfile in this folder (`railway.toml` is included).
4. Variables on the **portal** service:
   - `VIDYA_API_URL` = public HTTPS origin of the main VIDYA service (no trailing slash), e.g. `https://vidya-xxx.up.railway.app`
5. Variables on the **main VIDYA** service:
   - `TEACHER_PORTAL_BASE_URL` = public HTTPS origin of this portal (no trailing slash)
6. Generate a public domain for the portal service.
7. **R2 CORS**: add the portal origin to AllowedOrigins (same policy as the main app).

Teaching → Create PIN upload link will then share `https://<portal>/<token>` instead of a path on the main app.

## Local dev

```bash
# terminal 1 — main API
npm run server

# terminal 2 — portal
cd teacher-portal
npm install
VIDYA_API_URL=http://127.0.0.1:31415 npm run dev
```

Open `http://127.0.0.1:4173/<publicToken>` with the PIN from Teaching.
