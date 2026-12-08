/**
 * Cloudflare Stream Live client.
 *
 * Production: CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_STREAM_API_TOKEN
 * Scale tokens: STREAM_SIGNING_KEY_ID + STREAM_SIGNING_KEY_PEM (local JWT, no per-viewer API call)
 * Local/dev without Stream billing: STREAM_DEV_MOCK=true
 */
import crypto from "crypto";
import jwt from "jsonwebtoken";

const API_BASE = "https://api.cloudflare.com/client/v4";

const mockStore = new Map();

export const isStreamDevMock = () =>
  String(process.env.STREAM_DEV_MOCK || "").toLowerCase() === "true";

export const isStreamConfigured = () =>
  isStreamDevMock() ||
  Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID &&
      process.env.CLOUDFLARE_STREAM_API_TOKEN,
  );

export const getStreamAccountId = () =>
  process.env.CLOUDFLARE_ACCOUNT_ID || (isStreamDevMock() ? "mock-account" : null);

export const hasLocalSigningKey = () =>
  Boolean(
    process.env.STREAM_SIGNING_KEY_ID && process.env.STREAM_SIGNING_KEY_PEM,
  );

const streamError = (message, status = 500, code = "STREAM_ERROR") => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
};

const authHeaders = () => ({
  Authorization: `Bearer ${process.env.CLOUDFLARE_STREAM_API_TOKEN}`,
  "Content-Type": "application/json",
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const streamFetch = async (method, path, body, { retries = 3 } = {}) => {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!accountId || !process.env.CLOUDFLARE_STREAM_API_TOKEN) {
    throw streamError(
      "Cloudflare Stream is not configured",
      501,
      "STREAM_NOT_CONFIGURED",
    );
  }

  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let response;
    try {
      response = await fetch(`${API_BASE}/accounts/${accountId}${path}`, {
        method,
        headers: authHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (networkError) {
      lastError = streamError(
        networkError.message || "Stream API network error",
        502,
      );
      if (attempt < retries) {
        await sleep(250 * 2 ** attempt);
        continue;
      }
      throw lastError;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const retryable =
      response.status === 429 ||
      response.status === 408 ||
      response.status >= 500;

    if (!response.ok || payload?.success === false) {
      const detail =
        payload?.errors?.map((row) => row.message).join("; ") ||
        response.statusText ||
        "Stream API request failed";
      lastError = streamError(
        detail,
        response.status >= 400 ? response.status : 502,
      );
      if (retryable && attempt < retries) {
        const retryAfter = Number(response.headers.get("retry-after"));
        await sleep(
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 250 * 2 ** attempt,
        );
        continue;
      }
      throw lastError;
    }

    return payload?.result;
  }

  throw lastError || streamError("Stream API request failed", 502);
};

const customerHost = () => {
  const code = process.env.STREAM_CUSTOMER_CODE;
  if (code) return `https://customer-${code}.cloudflarestream.com`;
  return "https://videodelivery.net";
};

export const playbackManifestUrl = (idOrToken) =>
  `${customerHost()}/${idOrToken}/manifest/video.m3u8`;

const mockCreateLiveInput = (meta = {}) => {
  const uid = `mock-input-${crypto.randomUUID()}`;
  const streamKey = `mock-key-${crypto.randomBytes(12).toString("hex")}`;
  const record = {
    uid,
    rtmps: {
      url: "rtmps://live.cloudflare.com:443/live/",
      streamKey,
    },
    srt: {
      url: "srt://live.cloudflare.com:778",
      streamId: `mock/${streamKey}`,
      passphrase: streamKey,
    },
    webRTC: { url: null },
    recording: {
      mode: "automatic",
      requireSignedURLs: true,
      timeoutSeconds: 30,
    },
    meta,
    status: null,
    enabled: true,
    videos: [],
  };
  mockStore.set(uid, record);
  return record;
};

export const createLiveInput = async (meta = {}) => {
  if (isStreamDevMock()) {
    return mockCreateLiveInput(meta);
  }

  return streamFetch("POST", "/stream/live_inputs", {
    meta: {
      name: meta.title || meta.name || "VIDYA live lecture",
      vidyaLectureId: meta.vidyaLectureId,
      vidyaLiveSessionId: meta.vidyaLiveSessionId,
      courseId: meta.courseId,
    },
    recording: {
      mode: "automatic",
      requireSignedURLs: true,
      timeoutSeconds: Number(process.env.STREAM_TIMEOUT_SECONDS || 30),
      hideLiveViewerCount: false,
    },
    deleteRecordingAfterDays: process.env.STREAM_DELETE_RECORDING_AFTER_DAYS
      ? Number(process.env.STREAM_DELETE_RECORDING_AFTER_DAYS)
      : undefined,
  });
};

export const getLiveInput = async (liveInputId) => {
  if (isStreamDevMock()) {
    const row = mockStore.get(liveInputId);
    if (!row) throw streamError("Live input not found", 404);
    return row;
  }
  return streamFetch("GET", `/stream/live_inputs/${liveInputId}`);
};

export const disableLiveInput = async (liveInputId) => {
  if (isStreamDevMock()) {
    const row = mockStore.get(liveInputId);
    if (!row) throw streamError("Live input not found", 404);
    row.enabled = false;
    // Simulate disconnect → recording ready shortly for local finalize polls.
    if (!row.videos.some((video) => video.status?.state === "ready")) {
      const videoUid = `mock-video-${crypto.randomUUID()}`;
      row.videos.unshift({
        uid: videoUid,
        status: { state: "ready" },
        duration: 120,
        readyToStream: true,
        playback: {
          hls: playbackManifestUrl(videoUid),
        },
        meta: row.meta,
      });
    }
    return row;
  }

  // Prefer update enabled:false (widely supported); fall back to disable route.
  try {
    return await streamFetch("PUT", `/stream/live_inputs/${liveInputId}`, {
      enabled: false,
    });
  } catch (error) {
    if (error.status === 404 || error.status === 405) {
      return streamFetch("POST", `/stream/live_inputs/${liveInputId}/disable`);
    }
    throw error;
  }
};

export const listVideosForLiveInput = async (liveInputId) => {
  if (isStreamDevMock()) {
    const row = mockStore.get(liveInputId);
    return row?.videos || [];
  }
  return streamFetch("GET", `/stream/live_inputs/${liveInputId}/videos`);
};

/** Lightweight readiness check for Teaching / ops (no secrets returned). */
export const probeStreamApi = async () => {
  if (isStreamDevMock()) {
    return { ok: true, mode: "mock", message: "STREAM_DEV_MOCK is enabled" };
  }
  if (!isStreamConfigured()) {
    return {
      ok: false,
      mode: "unconfigured",
      message:
        "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_API_TOKEN",
    };
  }
  try {
    await streamFetch("GET", "/stream/live_inputs?per_page=1", undefined, {
      retries: 1,
    });
    return { ok: true, mode: "live", message: "Cloudflare Stream Live is reachable" };
  } catch (error) {
    return {
      ok: false,
      mode: "error",
      status: error.status || 502,
      message: error.message || "Stream API probe failed",
    };
  }
};

/**
 * Register Cloudflare Stream VOD notification URL (recording ready).
 * Live connect/disconnect still use /api/webhooks/cloudflare-stream.
 */
export const ensureStreamWebhook = async (notificationUrl) => {
  if (isStreamDevMock()) {
    return { ok: true, mode: "mock", skipped: true };
  }
  if (!notificationUrl) {
    return {
      ok: false,
      message: "notificationUrl is required to register Stream webhook",
    };
  }
  try {
    await streamFetch("PUT", "/stream/webhook", {
      notificationUrl,
    });
    return { ok: true, notificationUrl };
  } catch (error) {
    return {
      ok: false,
      status: error.status || 502,
      message: error.message || "Could not register Stream webhook",
    };
  }
};

/**
 * High-scale path: mint JWT locally (no Stream API call per viewer).
 * Low-volume fallback: POST /stream/{id}/token
 */
export const mintSignedPlaybackToken = async (videoOrInputId, ttlSeconds) => {
  const expSeconds =
    ttlSeconds || Number(process.env.STREAM_SIGN_TTL_SECONDS || 900);

  if (isStreamDevMock()) {
    return {
      token: `mock-token-${videoOrInputId}`,
      expiresAt: new Date(Date.now() + expSeconds * 1000).toISOString(),
      manifestUrl: playbackManifestUrl(`mock-token-${videoOrInputId}`),
      mock: true,
    };
  }

  if (hasLocalSigningKey()) {
    const kid = process.env.STREAM_SIGNING_KEY_ID;
    const pem = process.env.STREAM_SIGNING_KEY_PEM.replace(/\\n/g, "\n");
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      {
        sub: videoOrInputId,
        kid,
        exp: now + expSeconds,
        nbf: now - 5,
        accessRules: [{ type: "any", action: "allow" }],
      },
      pem,
      {
        algorithm: "RS256",
        keyid: kid,
        header: { kid, alg: "RS256" },
      },
    );
    return {
      token,
      expiresAt: new Date((now + expSeconds) * 1000).toISOString(),
      manifestUrl: playbackManifestUrl(token),
      local: true,
    };
  }

  const result = await streamFetch(
    "POST",
    `/stream/${videoOrInputId}/token`,
    { exp: expSeconds },
  );
  const token = result?.token;
  if (!token) {
    throw streamError("Stream token response missing token", 502);
  }
  return {
    token,
    expiresAt: new Date(Date.now() + expSeconds * 1000).toISOString(),
    manifestUrl: playbackManifestUrl(token),
    api: true,
  };
};

export const findReadyRecording = async (liveInputId) => {
  const videos = await listVideosForLiveInput(liveInputId);
  if (!Array.isArray(videos) || !videos.length) return null;

  const ready = videos.find(
    (video) =>
      video?.readyToStream ||
      video?.status?.state === "ready" ||
      video?.status === "ready",
  );
  if (ready) return ready;

  const live = videos.find(
    (video) =>
      video?.status?.state === "live-inprogress" ||
      video?.status === "live-inprogress",
  );
  return live || null;
};

const mockDownloads = new Map();

export const requestMp4Download = async (videoId) => {
  if (isStreamDevMock()) {
    const url = `${customerHost()}/${videoId}/downloads/default.mp4`;
    mockDownloads.set(videoId, {
      default: { status: "ready", url, percentComplete: 100 },
    });
    return mockDownloads.get(videoId);
  }
  return streamFetch("POST", `/stream/${videoId}/downloads`);
};

export const getMp4Download = async (videoId) => {
  if (isStreamDevMock()) {
    return (
      mockDownloads.get(videoId) || {
        default: { status: "error", url: null, percentComplete: 0 },
      }
    );
  }
  return streamFetch("GET", `/stream/${videoId}/downloads`);
};

export const waitForMp4DownloadUrl = async (
  videoId,
  { attempts = 20, delayMs = 3000 } = {},
) => {
  await requestMp4Download(videoId);
  for (let i = 0; i < attempts; i += 1) {
    const downloads = await getMp4Download(videoId);
    const row = downloads?.default;
    if (row?.status === "ready" && row?.url) {
      return row.url;
    }
    if (row?.status === "error") {
      throw streamError("Stream MP4 download failed", 502);
    }
    await sleep(delayMs);
  }
  throw streamError("Stream MP4 download was not ready in time", 504);
};

/** Best-effort delete of a Stream VOD / recording by uid. */
export const deleteStreamVideo = async (videoId) => {
  if (!videoId) return { skipped: true };
  if (isStreamDevMock()) {
    mockDownloads.delete(videoId);
    return { skipped: false, mock: true };
  }
  if (!isStreamConfigured()) return { skipped: true };
  try {
    await streamFetch("DELETE", `/stream/${videoId}`, undefined, { retries: 1 });
    return { skipped: false };
  } catch (error) {
    if (error.status === 404) return { skipped: false, missing: true };
    throw error;
  }
};

/** Best-effort delete of a live input (and its recordings when supported). */
export const deleteLiveInput = async (liveInputId) => {
  if (!liveInputId) return { skipped: true };
  if (isStreamDevMock()) {
    mockStore.delete(liveInputId);
    return { skipped: false, mock: true };
  }
  if (!isStreamConfigured()) return { skipped: true };
  try {
    await streamFetch("DELETE", `/stream/live_inputs/${liveInputId}`, undefined, {
      retries: 1,
    });
    return { skipped: false };
  } catch (error) {
    if (error.status === 404) return { skipped: false, missing: true };
    throw error;
  }
};

/** Test helper — clear in-memory mock inputs between tests. */
export const __resetStreamMockStore = () => {
  mockStore.clear();
  mockDownloads.clear();
};
