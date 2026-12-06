import { storageConfig } from "./storage.js";

export const isEnrollmentEnforced = () =>
  String(process.env.FEATURE_ENROLLMENT || "").toLowerCase() === "true";

export const isLiveLectureEnabled = () =>
  String(process.env.FEATURE_LIVE_LECTURE || "").toLowerCase() === "true";

/** After Stream VOD is ready, optionally copy MP4 into R2 for HLS pack (Path B). */
export const isLiveArchiveToR2Enabled = () =>
  String(process.env.STREAM_ARCHIVE_TO_R2 || "").toLowerCase() === "true";

export const streamDisconnectGraceMs = () => {
  const seconds = Number(
    process.env.STREAM_TIMEOUT_SECONDS ||
      process.env.STREAM_DISCONNECT_GRACE_SECONDS ||
      30,
  );
  const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 30;
  return Math.floor(safe * 1000);
};

export const isObjectStorageEnabled = () => {
  const config = storageConfig();
  return Boolean(
    config.endpoint &&
      config.bucket &&
      config.accessKeyId &&
      config.secretAccessKey,
  );
};