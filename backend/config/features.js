export const isEnrollmentEnforced = () =>
  String(process.env.FEATURE_ENROLLMENT || "").toLowerCase() === "true";

import { storageConfig } from "./storage.js";

export const isObjectStorageEnabled = () => {
  const config = storageConfig();
  return Boolean(
    config.endpoint &&
      config.bucket &&
      config.accessKeyId &&
      config.secretAccessKey,
  );
};