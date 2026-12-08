import {
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createReadStream, createWriteStream, promises as fsp } from "fs";
import { pipeline } from "stream/promises";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";

let client;

const getClient = () => {
  if (!isObjectStorageEnabled()) {
    throw new Error("Object storage is not configured");
  }
  if (!client) {
    const config = storageConfig();
    const forcePathStyle =
      config.endpoint.includes("storageapi.dev") ||
      config.endpoint.includes("r2.cloudflarestorage.com") ||
      String(process.env.STORAGE_FORCE_PATH_STYLE || "").toLowerCase() ===
        "true";
    client = new S3Client({
      region: config.region || "auto",
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle,
    });
  }
  return client;
};

export const headObject = async (key) => {
  const config = storageConfig();
  const command = new HeadObjectCommand({
    Bucket: config.bucket,
    Key: key,
  });
  return getClient().send(command);
};

export const putObject = async (key, body, contentType) => {
  const config = storageConfig();
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
  });
  return getClient().send(command);
};

export const getObjectBody = async (key) => {
  const config = storageConfig();
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
  });
  const response = await getClient().send(command);
  if (!response.Body) {
    throw new Error("Empty object body");
  }
  return response.Body.transformToString();
};

export const getObjectStream = async (key) => {
  const config = storageConfig();
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
  });
  const response = await getClient().send(command);
  if (!response.Body) {
    throw new Error("Empty object body");
  }
  return response.Body;
};

export const getSignedObjectUrl = async (key, expiresIn) => {
  const config = storageConfig();
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
  });
  const ttl = expiresIn ?? config.signTtlSeconds;
  return getSignedUrl(getClient(), command, { expiresIn: ttl });
};

export const headObjectExists = async (key) => {
  try {
    await headObject(key);
    return true;
  } catch {
    return false;
  }
};

export const createMultipartUpload = async (key, contentType) => {
  const config = storageConfig();
  const result = await getClient().send(
    new CreateMultipartUploadCommand({
      Bucket: config.bucket,
      Key: key,
      ContentType: contentType || "video/mp4",
    }),
  );
  if (!result.UploadId) {
    throw new Error("Multipart upload could not start");
  }
  return result.UploadId;
};

export const getPresignedUploadPartUrl = async (
  key,
  uploadId,
  partNumber,
  expiresIn = 3600,
) => {
  const config = storageConfig();
  const command = new UploadPartCommand({
    Bucket: config.bucket,
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
  });
  return getSignedUrl(getClient(), command, { expiresIn });
};

export const completeMultipartUpload = async (key, uploadId, parts) => {
  const config = storageConfig();
  const sorted = [...parts].sort((a, b) => a.PartNumber - b.PartNumber);
  await getClient().send(
    new CompleteMultipartUploadCommand({
      Bucket: config.bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: sorted },
    }),
  );
};

export const abortMultipartUpload = async (key, uploadId) => {
  const config = storageConfig();
  await getClient().send(
    new AbortMultipartUploadCommand({
      Bucket: config.bucket,
      Key: key,
      UploadId: uploadId,
    }),
  );
};

export const uploadPartBody = async (
  key,
  uploadId,
  partNumber,
  body,
  contentLength,
) => {
  const config = storageConfig();
  const input = {
    Bucket: config.bucket,
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
    Body: body,
  };
  if (Number.isFinite(contentLength) && contentLength > 0) {
    input.ContentLength = contentLength;
  }
  const result = await getClient().send(new UploadPartCommand(input));
  if (!result.ETag) {
    throw new Error(`Upload part ${partNumber} missing ETag`);
  }
  return { PartNumber: partNumber, ETag: result.ETag };
};

/**
 * Stream a local file to R2/S3 with multipart upload (for CLI / workers).
 * @param {string} key
 * @param {string} filePath
 * @param {{ contentType?: string, partSize?: number, onProgress?: (p: { sent: number, total: number, partNumber: number, partCount: number }) => void }} [options]
 */
export const uploadLocalFileMultipart = async (key, filePath, options = {}) => {
  const stats = await fsp.stat(filePath);
  const total = stats.size;
  const partSize = Math.max(
    5 * 1024 * 1024,
    Number(options.partSize || process.env.STORAGE_UPLOAD_PART_BYTES || 16 * 1024 * 1024),
  );
  const contentType = options.contentType || "video/mp4";
  const partCount = Math.max(1, Math.ceil(total / partSize));
  const uploadId = await createMultipartUpload(key, contentType);
  const parts = [];
  let sent = 0;

  try {
    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      const start = (partNumber - 1) * partSize;
      const end = Math.min(start + partSize, total) - 1;
      const length = end - start + 1;
      const body = createReadStream(filePath, { start, end });
      const part = await uploadPartBody(
        key,
        uploadId,
        partNumber,
        body,
        length,
      );
      parts.push(part);
      sent = end + 1;
      options.onProgress?.({
        sent,
        total,
        partNumber,
        partCount,
      });
    }
    await completeMultipartUpload(key, uploadId, parts);
    return { key, uploadId, bytes: total, partCount };
  } catch (error) {
    try {
      await abortMultipartUpload(key, uploadId);
    } catch {
      /* ignore */
    }
    throw error;
  }
};

export const downloadObjectToFile = async (key, destPath) => {
  const stream = await getObjectStream(key);
  await pipeline(stream, createWriteStream(destPath));
};

export const getCdnUrlForKey = (key) => {
  const config = storageConfig();
  if (config.publicBaseUrl) {
    const base = config.publicBaseUrl.replace(/\/$/, "");
    return `${base}/${key}`;
  }
  return null;
};