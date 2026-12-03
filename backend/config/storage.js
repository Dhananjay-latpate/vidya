const trim = (value) => (value == null ? "" : String(value).trim());

const pick = (...values) => {
  for (const value of values) {
    const next = trim(value);
    if (next) return next;
  }
  return "";
};

export const storageConfig = () => ({
  provider: pick(process.env.STORAGE_PROVIDER, "s3"),
  endpoint: pick(process.env.STORAGE_ENDPOINT, process.env.R2_ENDPOINT),
  bucket: pick(process.env.STORAGE_BUCKET, process.env.R2_BUCKET),
  region: pick(process.env.STORAGE_REGION, process.env.R2_REGION, "auto"),
  accessKeyId: pick(
    process.env.STORAGE_ACCESS_KEY_ID,
    process.env.R2_ACCESS_KEY_ID,
  ),
  secretAccessKey: pick(
    process.env.STORAGE_SECRET_ACCESS_KEY,
    process.env.R2_SECRET_ACCESS_KEY,
  ),
  publicBaseUrl: pick(process.env.STORAGE_CDN_BASE_URL),
  signTtlSeconds: Number(process.env.STORAGE_SIGN_TTL_SECONDS || 900),
});