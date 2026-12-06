/**
 * Cloudflare Stream Live client (L1 will call the API).
 * L0 only exposes configuration checks and placeholders.
 */

export const isStreamConfigured = () =>
  Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID &&
      process.env.CLOUDFLARE_STREAM_API_TOKEN,
  );

export const getStreamAccountId = () =>
  process.env.CLOUDFLARE_ACCOUNT_ID || null;

export const createLiveInput = async (_meta) => {
  if (!isStreamConfigured()) {
    const error = new Error("Cloudflare Stream is not configured");
    error.status = 501;
    error.code = "STREAM_NOT_CONFIGURED";
    throw error;
  }
  const error = new Error(
    "Stream Live API create is not implemented yet (phase L1)",
  );
  error.status = 501;
  error.code = "STREAM_L1_PENDING";
  throw error;
};

export const disableLiveInput = async (_liveInputId) => {
  if (!isStreamConfigured()) {
    const error = new Error("Cloudflare Stream is not configured");
    error.status = 501;
    error.code = "STREAM_NOT_CONFIGURED";
    throw error;
  }
  const error = new Error(
    "Stream Live API disable is not implemented yet (phase L1)",
  );
  error.status = 501;
  error.code = "STREAM_L1_PENDING";
  throw error;
};
