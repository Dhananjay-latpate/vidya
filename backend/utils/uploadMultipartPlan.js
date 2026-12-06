/** S3-compatible multipart limits (R2 follows S3). */
export const S3_MIN_PART_BYTES = 5 * 1024 * 1024;
export const S3_MAX_PARTS = 10_000;
export const DEFAULT_PART_BYTES = 64 * 1024 * 1024;
export const DEFAULT_PRESIGN_BATCH = 32;
export const DEFAULT_UPLOAD_CONCURRENCY = 4;

/**
 * Pick part size so huge files stay within S3's 10,000-part cap.
 * @param {number} fileSizeBytes
 * @param {number} [preferredPartBytes]
 */
export const planMultipartUpload = (fileSizeBytes, preferredPartBytes) => {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    throw new Error("fileSize must be a positive number");
  }

  let partSize = Number(
    preferredPartBytes || process.env.STORAGE_UPLOAD_PART_BYTES || DEFAULT_PART_BYTES,
  );
  if (!Number.isFinite(partSize) || partSize < S3_MIN_PART_BYTES) {
    partSize = DEFAULT_PART_BYTES;
  }

  let partCount = Math.max(1, Math.ceil(fileSizeBytes / partSize));
  if (partCount > S3_MAX_PARTS) {
    partSize = Math.ceil(fileSizeBytes / S3_MAX_PARTS);
    if (partSize < S3_MIN_PART_BYTES) {
      throw new Error(
        `File exceeds maximum multipart size (~${Math.floor((S3_MAX_PARTS * S3_MIN_PART_BYTES) / (1024 ** 3))} GiB at minimum part size)`,
      );
    }
    partCount = Math.ceil(fileSizeBytes / partSize);
  }

  if (partCount > S3_MAX_PARTS) {
    throw new Error("File is too large for S3 multipart upload");
  }

  return { partSize, partCount };
};