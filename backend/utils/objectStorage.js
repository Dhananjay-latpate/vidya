import {
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  ListPartsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createWriteStream } from "fs";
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

export const listMultipartUploadParts = async (key, uploadId) => {
  const config = storageConfig();
  const collected = [];
  let partNumberMarker;
  for (let page = 0; page < 50; page += 1) {
    const result = await getClient().send(
      new ListPartsCommand({
        Bucket: config.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumberMarker: partNumberMarker,
      }),
    );
    for (const part of result.Parts || []) {
      if (part.PartNumber == null || !part.ETag) continue;
      collected.push({
        PartNumber: part.PartNumber,
        ETag: String(part.ETag).replace(/"/g, ""),
      });
    }
    if (!result.IsTruncated) break;
    partNumberMarker = result.NextPartNumberMarker;
    if (partNumberMarker == null) break;
  }
  return collected.sort((a, b) => a.PartNumber - b.PartNumber);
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