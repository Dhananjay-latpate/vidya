# Teacher upload portal (standalone → Cloudflare R2)

A **separate** Railway service. Teachers never open the main VIDYA app.

Flow:

1. Open the shared link + enter the **6-digit PIN**.
2. **One upload window**: section → topic title → select multiple videos → upload.
3. Browser uploads **directly to Cloudflare R2** (presigned multipart). This service only issues the PIN session and R2 part URLs, and writes catalog rows in Postgres.

## Deploy (Railway — second service)

1. Service **teacher-portal**, repo root, same root `Dockerfile` as `vidya`.
2. Set `VIDYA_PROCESS=teacher-portal` (entrypoint starts the R2 upload SPA+API).
3. Variables on **teacher-portal** (same project as `vidya`):
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (or the same URL as `vidya`)
   - `DATABASE_SSL` = same as `vidya`
   - `STORAGE_PROVIDER` / `STORAGE_ENDPOINT` / `STORAGE_BUCKET` / `STORAGE_REGION`
   - `STORAGE_ACCESS_KEY_ID` / `STORAGE_SECRET_ACCESS_KEY` (or `R2_*` equivalents)
   - `PORT=8080`
   - `VIDYA_DATA_PATH=/tmp/vidya-portal-data`
   - Healthcheck path: `/healthz`
4. On **vidya**: `TEACHER_PORTAL_BASE_URL=https://<portal-domain>`
5. **R2 CORS**: allow the portal origin for `PUT`/`GET`/`HEAD` with `ETag` exposed.

Teaching → Create PIN upload link shares `https://<portal>/<token>`.

## Local

```bash
# From repo root, with DATABASE_URL + STORAGE_* in the environment:
cd teacher-portal && npm install && npm run build
node api-server.mjs
```
