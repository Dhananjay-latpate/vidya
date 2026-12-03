export const isEnrollmentEnforced = () =>
  String(process.env.FEATURE_ENROLLMENT || "").toLowerCase() === "true";

export const isObjectStorageEnabled = () =>
  Boolean(
    process.env.STORAGE_ENDPOINT &&
      process.env.STORAGE_BUCKET &&
      process.env.STORAGE_ACCESS_KEY_ID &&
      process.env.STORAGE_SECRET_ACCESS_KEY,
  );