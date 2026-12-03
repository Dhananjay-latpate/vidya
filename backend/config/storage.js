const trim = (value) => (value == null ? "" : String(value).trim());

export const storageConfig = () => ({
  provider: trim(process.env.STORAGE_PROVIDER || "s3"),
  endpoint: trim(process.env.STORAGE_ENDPOINT),
  bucket: trim(process.env.STORAGE_BUCKET),
  region: trim(process.env.STORAGE_REGION || "auto"),
  accessKeyId: trim(process.env.STORAGE_ACCESS_KEY_ID),
  secretAccessKey: trim(process.env.STORAGE_SECRET_ACCESS_KEY),
  publicBaseUrl: trim(process.env.STORAGE_CDN_BASE_URL),
  signTtlSeconds: Number(process.env.STORAGE_SIGN_TTL_SECONDS || 900),
});