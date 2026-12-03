# GPU burst encoding (pay per job)

Run HLS encoding on an **ephemeral GPU** that **starts when a lecture is queued** and **shuts down when the queue is empty** — you pay only for GPU minutes used (e.g. RunPod on-demand).

## Flow

```text
Upload completes → Lecture mediaStatus=pending
        │
        ▼
Railway API (MEDIA_ENCODE_DISPATCH=runpod)
        │  creates GPU pod if none running
        ▼
GPU pod: VIDYA_PROCESS=media-worker, MEDIA_WORKER_BURST=true
        │  NVENC HLS → R2, FFmpeg reads master via signed URL
        ▼
No pending jobs → worker exits → pod terminated (RUNPOD_POD_ID)
```

## Railway (`vidya` API) variables

| Variable | Example |
|----------|---------|
| `MEDIA_ENCODE_DISPATCH` | `runpod` (or `webhook`) |
| `MEDIA_WORKER_INLINE` | `false` |
| `RUNPOD_API_KEY` | RunPod API key (secret) |
| `RUNPOD_ENCODER_IMAGE` | Your GHCR image built from this repo’s `Dockerfile` |
| or `RUNPOD_ENCODER_TEMPLATE_ID` | Saved RunPod template with same env |
| `RUNPOD_GPU_TYPE_IDS` | `NVIDIA GeForce RTX 4090` (comma-separated fallbacks OK) |
| `RUNPOD_ENCODER_POD_NAME` | `vidya-gpu-encode` (reuse one pod per burst batch) |
| `DATABASE_URL` | Same Postgres as API (copied into pod env) |
| `STORAGE_*` / `R2_*` | Same as API |

Optional webhook instead of RunPod:

| Variable | Purpose |
|----------|---------|
| `GPU_ENCODE_WEBHOOK_URL` | POST JSON `{ lectureId, objectKey, trigger }` to your orchestrator |
| `GPU_ENCODE_WEBHOOK_SECRET` | Sent as `X-Vidya-Encode-Secret` |

## RunPod template / container

### Build the GPU worker image (recommended)

From repo root:

```bash
chmod +x scripts/build-gpu-worker-image.sh
docker build -f Dockerfile.gpu -t vidya-gpu-worker:latest .

# Push to GHCR (example)
# docker tag vidya-gpu-worker:latest ghcr.io/YOUR_ORG/vidya-gpu-worker:latest
# docker push ghcr.io/YOUR_ORG/vidya-gpu-worker:latest
```

Or: `GPU_WORKER_PUSH=ghcr.io/YOUR_ORG/vidya-gpu-worker:latest ./scripts/build-gpu-worker-image.sh vidya-gpu-worker:latest`

`Dockerfile.gpu` uses **CUDA runtime + apt `ffmpeg`** (`FFMPEG_PATH=/usr/bin/ffmpeg`) for NVENC on the pod.

1. Set Railway `RUNPOD_ENCODER_IMAGE` to your pushed tag.
2. Create a RunPod **template** (optional) pointing at the same image.
3. Set container env (template defaults):
   - `VIDYA_PROCESS=media-worker`
   - `MEDIA_WORKER_BURST=true`
   - `MEDIA_ENCODE_FROM_R2_URL=true`
   - `VIDYA_DATA_PATH=/tmp/vidya`
   - `RUNPOD_POD_ID` — in RunPod UI add env `RUNPOD_POD_ID` = pod id placeholder if supported, or use RunPod’s metadata injection so shutdown can `DELETE /v1/pods/{id}`.

Worker variables mirrored from API (`buildRunpodEncoderEnv` copies allowlisted storage/DB vars when the API creates the pod).

**Disk:** default `MEDIA_ENCODE_FROM_R2_URL=true` avoids downloading 30 GiB masters; only HLS scratch uses container disk (`RUNPOD_CONTAINER_DISK_GB`, default 80).

## Cost pattern

- **API pod:** small always-on Railway service.
- **GPU pod:** billed per second while **RUNNING**; terminate after `MEDIA_WORKER_BURST` drains `pending`.
- Multiple uploads while a pod is running **reuse** the same pod (no duplicate starts).

## Verify

1. Set `MEDIA_ENCODE_DISPATCH=runpod` on API; disable inline worker.
2. Upload a test lecture → API log: `[gpu-dispatch] started RunPod pod …`
3. RunPod dashboard → pod **RUNNING** → logs show `h264_nvenc` or `[transcode] using hardware encoder`
4. Lecture → **Ready**; pod **terminated**.

## Rollback

- Unset `MEDIA_ENCODE_DISPATCH`
- `MEDIA_WORKER_INLINE=true` or dedicated CPU worker ([railway-dedicated-media-worker.md](./railway-dedicated-media-worker.md))

## Alternative providers

`MEDIA_ENCODE_DISPATCH=webhook` lets you start **Modal**, **Vast.ai**, or a cloud VM from your own script — same worker entrypoint (`media-worker.js` + burst mode).