import {
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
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

export const getCdnUrlForKey = (key) => {
  const config = storageConfig();
  if (config.publicBaseUrl) {
    const base = config.publicBaseUrl.replace(/\/$/, "");
    return `${base}/${key}`;
  }
  return null;
};