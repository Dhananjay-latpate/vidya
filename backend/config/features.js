import { storageConfig } from "./storage.js";

export const isEnrollmentEnforced = () =>
  String(process.env.FEATURE_ENROLLMENT || "").toLowerCase() === "true";

export const isLiveLectureEnabled = () =>
  String(process.env.FEATURE_LIVE_LECTURE || "").toLowerCase() === "true";

export const isObjectStorageEnabled = () => {
  const config = storageConfig();
  return Boolean(
    config.endpoint &&
      config.bucket &&
      config.accessKeyId &&
      config.secretAccessKey,
  );
};