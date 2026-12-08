import sequelize, {
  databaseDialect,
  resolveDatabaseConfig,
} from "../config/database.js";
import { Lecture } from "../models/index.js";
import {
  isLiveArchiveToR2Enabled,
  isLiveLectureEnabled,
  isObjectStorageEnabled,
} from "../config/features.js";
import {
  isStreamConfigured,
  isStreamDevMock,
} from "./cloudflareStream.js";
import { storageConfig } from "../config/storage.js";

const mediaQueueCounts = async () => {
  const statuses = ["pending", "processing", "failed", "ready", "uploading"];
  const counts = {};
  await Promise.all(
    statuses.map(async (status) => {
      counts[status] = await Lecture.count({ where: { mediaStatus: status } });
    }),
  );
  return counts;
};

/**
 * Public, secret-free snapshot used by /api/health and load-test proof scripts.
 */
export const buildScaleHealth = async () => {
  const dialect = databaseDialect();
  const dbConfig = resolveDatabaseConfig();
  const storageOn = isObjectStorageEnabled();
  let cdnBase = "";
  try {
    cdnBase = storageOn ? String(storageConfig().publicBaseUrl || "").trim() : "";
  } catch {
    cdnBase = "";
  }
  const cdnConfigured = Boolean(cdnBase);
  const streamDevMock = isStreamDevMock();
  const streamConfigured = isStreamConfigured();

  let mediaQueue = null;
  try {
    mediaQueue = await mediaQueueCounts();
  } catch (error) {
    mediaQueue = { error: error.message || "unavailable" };
  }

  const warnings = [];
  if (dialect !== "postgres") {
    warnings.push(
      "SQLite cannot scale across API + media-worker replicas — set DATABASE_URL (Postgres).",
    );
  }
  if (!storageOn) {
    warnings.push("Object storage disabled — VOD will stay on Railway disk/API.");
  }
  if (storageOn && !cdnConfigured) {
    warnings.push(
      "STORAGE_CDN_BASE_URL unset — playback uses hls-api (video bytes transit Railway).",
    );
  }
  if (String(process.env.MEDIA_WORKER_INLINE || "true").toLowerCase() !== "false") {
    warnings.push(
      "MEDIA_WORKER_INLINE is on — FFmpeg shares CPU with the API; prefer a dedicated media-worker on Pro.",
    );
  }
  if (streamConfigured && !streamDevMock) {
    if (
      !process.env.STREAM_SIGNING_KEY_ID ||
      !process.env.STREAM_SIGNING_KEY_PEM
    ) {
      warnings.push(
        "Stream live/VOD without STREAM_SIGNING_KEY_* — per-viewer /token API under class-start load.",
      );
    }
  }
  if (streamDevMock) {
    warnings.push("STREAM_DEV_MOCK is enabled — not production-ready for real live.");
  }

  const readyForHerd =
    dialect === "postgres" &&
    storageOn &&
    cdnConfigured &&
    warnings.filter((w) => w.includes("hls-api") || w.includes("SQLite")).length ===
      0;

  return {
    ok: true,
    dialect,
    pool: {
      max: dialect === "postgres" ? dbConfig.pool?.max ?? null : null,
    },
    features: {
      liveLecture: isLiveLectureEnabled(),
      streamDevMock,
      streamConfigured,
      streamMode: streamDevMock
        ? "mock"
        : streamConfigured
          ? "live"
          : "unconfigured",
      streamArchiveToR2: isLiveArchiveToR2Enabled(),
      objectStorage: storageOn,
      cdnConfigured,
      mediaWorkerInline:
        String(process.env.MEDIA_WORKER_INLINE || "true").toLowerCase() !==
        "false",
    },
    playback: {
      preferredModeWhenReady: cdnConfigured ? "hls-cdn" : "hls-api",
      cdnBaseHost: cdnBase
        ? (() => {
            try {
              return new URL(cdnBase).host;
            } catch {
              return null;
            }
          })()
        : null,
    },
    mediaQueue,
    scale: {
      readyForHerdLoadTest: readyForHerd,
      targetRegisteredUsers: 5000,
      targetConcurrentSteady: "2000-3000",
      targetConcurrentPeak: 5000,
      warnings,
    },
    db: {
      reachable: true,
      dialect,
    },
  };
};

export const pingDatabase = async () => {
  await sequelize.authenticate();
};
