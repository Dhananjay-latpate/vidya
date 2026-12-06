/**
 * Start ephemeral GPU (or other burst) encoders when lectures enter `pending`.
 *
 * MEDIA_ENCODE_DISPATCH=runpod | webhook | (unset = local CPU worker)
 */

const RUNPOD_API = "https://rest.runpod.io/v1";

export const mediaEncodeDispatchMode = () =>
  String(process.env.MEDIA_ENCODE_DISPATCH || "").trim().toLowerCase();

export const isGpuBurstDispatchEnabled = () =>
  mediaEncodeDispatchMode() === "runpod" ||
  mediaEncodeDispatchMode() === "webhook";

/** API / inline workers should not encode when burst GPU is configured. */
export const shouldRunLocalMediaEncoder = () => {
  if (!isGpuBurstDispatchEnabled()) return true;
  return String(process.env.VIDYA_PROCESS || "") === "media-worker";
};

const runpodHeaders = () => {
  const key = process.env.RUNPOD_API_KEY;
  if (!key) return null;
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
};

const parseGpuTypeIds = () => {
  const raw =
    process.env.RUNPOD_GPU_TYPE_IDS ||
    process.env.RUNPOD_GPU_TYPE_ID ||
    "NVIDIA GeForce RTX 4090";
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
};

export const buildRunpodEncoderEnv = () => {
  const allow = [
    "DATABASE_URL",
    "DATABASE_SSL",
    "DATABASE_POOL_MAX",
    "STORAGE_PROVIDER",
    "STORAGE_ENDPOINT",
    "STORAGE_BUCKET",
    "STORAGE_REGION",
    "STORAGE_ACCESS_KEY_ID",
    "STORAGE_SECRET_ACCESS_KEY",
    "R2_ENDPOINT",
    "R2_BUCKET",
    "R2_REGION",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "STORAGE_FORCE_PATH_STYLE",
    "MEDIA_ENCODE_FROM_R2_URL",
    "MEDIA_ENCODE_SIGN_TTL_SECONDS",
    "HLS_EDU_PROFILES",
    "FFMPEG_PATH",
    "FFPROBE_PATH",
  ];
  const env = {
    VIDYA_PROCESS: "media-worker",
    MEDIA_WORKER_BURST: "true",
    MEDIA_ENCODE_FROM_R2_URL: "true",
    VIDYA_DATA_PATH: "/tmp/vidya",
    FFMPEG_PATH: process.env.RUNPOD_FFMPEG_PATH || "/usr/bin/ffmpeg",
    FFPROBE_PATH: process.env.RUNPOD_FFPROBE_PATH || "/usr/bin/ffprobe",
  };
  for (const name of allow) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
};

const listRunpodPodsByName = async (podName) => {
  const headers = runpodHeaders();
  if (!headers) return [];
  const url = `${RUNPOD_API}/pods?name=${encodeURIComponent(podName)}`;
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`RunPod list pods failed (${response.status})`);
  }
  const data = await response.json();
  return Array.isArray(data) ? data : [];
};

export const terminateRunpodPod = async (podId) => {
  const headers = runpodHeaders();
  if (!headers || !podId) return false;
  const response = await fetch(`${RUNPOD_API}/pods/${podId}`, {
    method: "DELETE",
    headers,
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`RunPod terminate failed (${response.status})`);
  }
  return true;
};

const createRunpodEncoderPod = async (podName) => {
  const headers = runpodHeaders();
  const imageName =
    process.env.RUNPOD_ENCODER_IMAGE ||
    process.env.RUNPOD_IMAGE_NAME;
  const templateId = process.env.RUNPOD_ENCODER_TEMPLATE_ID;

  if (!headers) {
    throw new Error("RUNPOD_API_KEY is not set");
  }
  if (!imageName && !templateId) {
    throw new Error(
      "Set RUNPOD_ENCODER_IMAGE (container) or RUNPOD_ENCODER_TEMPLATE_ID",
    );
  }

  const body = {
    name: podName,
    gpuTypeIds: parseGpuTypeIds(),
    gpuCount: Number(process.env.RUNPOD_GPU_COUNT || 1),
    cloudType: process.env.RUNPOD_CLOUD_TYPE || "SECURE",
    containerDiskInGb: Number(process.env.RUNPOD_CONTAINER_DISK_GB || 80),
    volumeInGb: Number(process.env.RUNPOD_VOLUME_GB || 0),
    env: buildRunpodEncoderEnv(),
    supportPublicIp: false,
  };
  if (templateId) {
    body.templateId = templateId;
  } else {
    body.imageName = imageName;
  }

  const response = await fetch(`${RUNPOD_API}/pods`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail =
      typeof payload === "object" ? JSON.stringify(payload) : String(payload);
    throw new Error(`RunPod create pod failed (${response.status}): ${detail}`);
  }
  return payload;
};

const dispatchRunpod = async ({ lectureId, trigger }) => {
  const podName =
    process.env.RUNPOD_ENCODER_POD_NAME || "vidya-gpu-encode";
  const existing = await listRunpodPodsByName(podName);
  const active = existing.filter((pod) =>
    ["RUNNING", "STARTING", "CREATED"].includes(
      String(pod.desiredStatus || pod.status || "").toUpperCase(),
    ),
  );
  if (active.length > 0) {
    console.log(
      `[gpu-dispatch] RunPod encoder already active (${active[0].id}) for lecture ${lectureId}`,
    );
    return { dispatched: true, provider: "runpod", podId: active[0].id, reused: true };
  }

  const created = await createRunpodEncoderPod(podName);
  console.log(
    `[gpu-dispatch] started RunPod pod ${created.id} (${trigger}) for lecture ${lectureId}`,
  );
  return {
    dispatched: true,
    provider: "runpod",
    podId: created.id,
    reused: false,
  };
};

const dispatchWebhook = async ({ lectureId, objectKey, trigger }) => {
  const url = process.env.GPU_ENCODE_WEBHOOK_URL;
  if (!url) {
    throw new Error("GPU_ENCODE_WEBHOOK_URL is not set");
  }
  const headers = { "Content-Type": "application/json" };
  const secret = process.env.GPU_ENCODE_WEBHOOK_SECRET;
  if (secret) headers["X-Vidya-Encode-Secret"] = secret;

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      lectureId,
      objectKey: objectKey || null,
      trigger,
      ts: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    throw new Error(`GPU encode webhook failed (${response.status})`);
  }
  return { dispatched: true, provider: "webhook" };
};

/**
 * @param {{ lectureId: number|string, objectKey?: string|null, trigger?: string }} params
 */
export const dispatchBurstEncode = async ({
  lectureId,
  objectKey = null,
  trigger = "pending",
}) => {
  const mode = mediaEncodeDispatchMode();
  if (!mode) return { dispatched: false, reason: "dispatch_disabled" };

  try {
    if (mode === "runpod") return await dispatchRunpod({ lectureId, trigger });
    if (mode === "webhook") {
      return await dispatchWebhook({ lectureId, objectKey, trigger });
    }
    return { dispatched: false, reason: "unknown_mode" };
  } catch (error) {
    console.error("[gpu-dispatch] failed:", error.message);
    return { dispatched: false, error: error.message };
  }
};