import { isObjectStorageEnabled } from "../config/features.js";
import { processPendingMediaJobs } from "./mediaPipeline.js";

const defaultIntervalMs = Number(process.env.MEDIA_WORKER_INTERVAL_MS || 30_000);
const inlineBatchSize = Number(process.env.MEDIA_WORKER_BATCH_SIZE || 1);

export const isInlineMediaWorkerEnabled = () =>
  String(process.env.MEDIA_WORKER_INLINE || "").toLowerCase() === "true";

export const startInlineMediaWorker = () => {
  if (!isInlineMediaWorkerEnabled()) {
    console.log(
      "[media-worker] inline worker disabled (set MEDIA_WORKER_INLINE=true on API, or run dedicated worker service)",
    );
    return null;
  }
  if (!isObjectStorageEnabled()) {
    console.log("[media-worker] inline worker skipped (storage not configured)");
    return null;
  }
  const intervalMs = defaultIntervalMs;
  console.log(`[media-worker] inline polling every ${intervalMs}ms`);
  const tick = async () => {
    try {
      const result = await processPendingMediaJobs(inlineBatchSize);
      if (result.processed > 0) {
        console.log(`[media-worker] processed ${result.processed} lecture(s)`);
      }
    } catch (error) {
      console.error("[media-worker] tick failed:", error.message);
    }
  };
  tick();
  return setInterval(tick, intervalMs);
};
