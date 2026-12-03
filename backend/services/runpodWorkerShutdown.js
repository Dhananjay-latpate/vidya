import { terminateRunpodPod } from "./mediaEncodeDispatch.js";

/** Stop billing when burst GPU worker has no more jobs. */
export const shutdownBurstWorkerHost = async () => {
  const podId = process.env.RUNPOD_POD_ID;
  if (
    String(process.env.MEDIA_WORKER_TERMINATE_POD || "true").toLowerCase() ===
      "false" ||
    !podId
  ) {
    return { terminated: false, reason: "terminate_disabled_or_missing_pod_id" };
  }
  try {
    await terminateRunpodPod(podId);
    console.log(`[media-worker] terminated RunPod pod ${podId}`);
    return { terminated: true, podId };
  } catch (error) {
    console.error("[media-worker] RunPod terminate failed:", error.message);
    return { terminated: false, error: error.message };
  }
};