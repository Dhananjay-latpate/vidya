# Cloudflare CDN custom domain on R2 (Phase C)

VIDYA can play private HLS through the API (`hls-api`) without a public bucket. For **5k concurrent streams**, offload segment bytes to the **Cloudflare edge** with a **custom domain** on your R2 bucket.

## Paths

| Mode | When | Student traffic |
| --- | --- | --- |
| `hls-api` | `STORAGE_CDN_BASE_URL` empty (default) | Manifests + `.ts` via Railway API |
| `hls-cdn` | `STORAGE_CDN_BASE_URL` set | Manifest + segments from CDN hostname |
| `legacy-api` | Local disk lectures | On-demand FFmpeg on Railway (pilot only) |

## 1. Custom domain on R2

1. Cloudflare dashboard → **R2** → bucket `vidya-lectures` → **Settings** → **Custom Domains**.
2. Add e.g. `video.yourdomain.com` (zone must be on Cloudflare).
3. Confirm DNS and **Active** status.

## 2. Bucket access for CDN playback

**Public bucket (simplest for education HLS):**

- Enable public access for prefix `lectures/` **or** use R2 public bucket + custom domain.
- Lecture privacy then relies on **obscure object keys** + short-lived grants — for stricter DRM use Workers or signed URLs (future).

**Private bucket (current production):**

- Keep using **`hls-api`** until you add Cloudflare Workers / token auth in front of the bucket.
- Setting `STORAGE_CDN_BASE_URL` alone does **not** make a private bucket playable without public read or signed segment URLs.

## 3. Railway variable

When objects are readable on the custom domain:

```text
STORAGE_CDN_BASE_URL=https://video.yourdomain.com
```

No trailing slash. Redeploy vidya.

`POST /api/course/playback/grant` returns `mode: "hls-cdn"` and manifest URL under that host when `lecture.hlsManifestKey` is set.

## 4. Cache rules (Cloudflare)

Recommended starting point:

| Pattern | TTL | Notes |
| --- | --- | --- |
| `*.ts`, `*.m4s` | 7–30 days | Immutable segments (`Cache-Control: public, max-age=31536000, immutable` on upload if you customize worker) |
| `*.m3u8` | 1–5 minutes or bypass | Master/variant playlists change rarely after publish |

Goal: **≥ 90%** of segment bytes served from edge ([scaling cost doc](./production-scaling-cost.md)).

## 5. Verify

1. Admin → `GET /api/storage/health` (R2 write/read).
2. Same response includes `cdn` block when `STORAGE_CDN_BASE_URL` is set.
3. Play a **Cloud HLS** lecture on mobile — player badge should show **cdn** instead of API gateway only.

## 6. Direct upload CORS (teachers)

R2 CORS policy must still allow your **Railway app origin** for multipart `PUT` — see [cloudflare-r2-railway.md](./cloudflare-r2-railway.md). CDN domain is for **students**, not teacher uploads.

---

Related: [cloudflare-r2-railway.md](./cloudflare-r2-railway.md), [production-scaling-cost.md](./production-scaling-cost.md).