#!/usr/bin/env node
/**
 * Archive teacher-uploaded master videos from Cloudflare R2 to Firebase Storage.
 *
 *   node archive.mjs plan            Build + print the manifest. Needs R2 + DATABASE_URL only.
 *   node archive.mjs run             Copy files (resumable, idempotent). Needs Firebase creds.
 *   node archive.mjs verify          Re-check size + stored r2Key for every manifest item.
 *   node archive.mjs catalog         Write the Firestore catalog for files that verified OK.
 *
 * Streams R2 -> Firebase with no local disk. Never deletes anything from R2.
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Firestore } from "@google-cloud/firestore";
import { Storage } from "@google-cloud/storage";
import pg from "pg";
import { buildManifest, runPool, slugify, withRetry } from "./lib.mjs";

const env = (...names) => {
  for (const name of names) {
    const value = String(process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
};

const mode = process.argv[2] || "plan";
const concurrency = Number(env("ARCHIVE_CONCURRENCY") || 3);
const prefix = env("ARCHIVE_PREFIX") || "Teacher Lecture Batch";

const r2 = {
  endpoint: env("STORAGE_ENDPOINT", "R2_ENDPOINT"),
  bucket: env("STORAGE_BUCKET", "R2_BUCKET"),
  accessKeyId: env("STORAGE_ACCESS_KEY_ID", "R2_ACCESS_KEY_ID"),
  secretAccessKey: env("STORAGE_SECRET_ACCESS_KEY", "R2_SECRET_ACCESS_KEY"),
};
if (!r2.endpoint || !r2.bucket || !r2.accessKeyId || !r2.secretAccessKey) {
  throw new Error("R2 credentials missing (STORAGE_* or R2_*)");
}

const s3 = new S3Client({
  region: "auto",
  endpoint: r2.endpoint,
  credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey },
  forcePathStyle: true,
});

const listMasters = async () => {
  const sizes = new Map();
  let token;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: r2.bucket, Prefix: "lectures/", ContinuationToken: token }),
    );
    for (const obj of page.Contents || []) {
      if (/\/master\.[a-z0-9]+$/i.test(obj.Key)) sizes.set(obj.Key, obj.Size);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return sizes;
};

const loadCatalog = async () => {
  const client = new pg.Client({
    connectionString: env("DATABASE_URL"),
    ssl: env("DATABASE_SSL") === "true" ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();
  try {
    const { rows } = await client.query(`
      SELECT l.id, COALESCE(l."cleanedName", l."originalName") AS title,
             l."originalName", l."objectKey", l."createdAt",
             COALESCE(s."cleanedName", s."originalName") AS "sectionName"
      FROM "Lectures" l JOIN "Sections" s ON s.id = l."SectionId"
      WHERE l."objectKey" IS NOT NULL
    `);
    return rows;
  } finally {
    await client.end();
  }
};

const firebaseCredentials = () => {
  const json = env("FIREBASE_SERVICE_ACCOUNT_JSON");
  const credentials = json
    ? JSON.parse(json.startsWith("{") ? json : Buffer.from(json, "base64").toString("utf8"))
    : {
        client_email: env("FIREBASE_CLIENT_EMAIL"),
        private_key: env("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
      };
  if (!credentials.client_email || !credentials.private_key) {
    throw new Error(
      "Firebase credentials missing (FIREBASE_SERVICE_ACCOUNT_JSON, or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)",
    );
  }
  return {
    credentials,
    projectId: env("FIREBASE_PROJECT_ID") || credentials.project_id,
  };
};

const firebaseBucket = () => {
  const bucketName = env("FIREBASE_STORAGE_BUCKET");
  if (!bucketName) throw new Error("FIREBASE_STORAGE_BUCKET missing");
  return new Storage(firebaseCredentials()).bucket(bucketName);
};

const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;

const copyOne = async (bucket, item) => {
  const file = bucket.file(item.destination);
  const [exists] = await file.exists();
  if (exists) {
    const [meta] = await file.getMetadata();
    if (Number(meta.size) === item.bytes && meta.metadata?.r2Key === item.r2Key) {
      return "skipped";
    }
  }
  await withRetry(
    async () => {
      const object = await s3.send(new GetObjectCommand({ Bucket: r2.bucket, Key: item.r2Key }));
      await pipeline(
        Readable.from(object.Body),
        file.createWriteStream({
          resumable: true,
          validation: "crc32c",
          contentType: object.ContentType || "video/mp4",
          metadata: { metadata: { lectureId: item.lectureId, r2Key: item.r2Key, title: item.title } },
        }),
      );
    },
    {
      onRetry: (error, attempt) =>
        console.warn(`retry ${attempt} ${item.destination}: ${error.message}`),
    },
  );
  const [meta] = await file.getMetadata();
  if (Number(meta.size) !== item.bytes) {
    throw new Error(`Size mismatch for ${item.destination}: ${meta.size} != ${item.bytes}`);
  }
  return "copied";
};

const main = async () => {
  const [catalog, sizes] = await Promise.all([loadCatalog(), listMasters()]);
  const manifest = buildManifest(catalog, sizes, { prefix });
  const summary = {
    files: manifest.items.length,
    total: gb(manifest.totalBytes),
    subjects: manifest.subjects,
    supersededDuplicatesSkipped: manifest.superseded.length,
    unreferencedMastersSkipped: manifest.unreferenced.length,
  };
  fs.writeFileSync("manifest.json", JSON.stringify(manifest, null, 1));
  console.log("manifest.json written", summary);

  if (mode === "plan") return;

  const bucket = firebaseBucket();
  if (mode === "catalog") {
    await writeCatalog(bucket, manifest);
    return;
  }
  const stats = { copied: 0, skipped: 0, verified: 0, failed: 0, bytes: 0 };
  const failures = [];
  await runPool(manifest.items, concurrency, async (item, index) => {
    try {
      const result =
        mode === "verify"
          ? await verifyOne(bucket, item)
          : await copyOne(bucket, item);
      stats[result] += 1;
      stats.bytes += item.bytes;
      console.log(`[${index + 1}/${manifest.items.length}] ${result} ${item.destination}`);
    } catch (error) {
      stats.failed += 1;
      failures.push({ destination: item.destination, error: error.message });
      console.error(`[${index + 1}] FAILED ${item.destination}: ${error.message}`);
    }
  });
  console.log(JSON.stringify({ mode, ...stats, bytes: gb(stats.bytes), failures }, null, 2));
  if (stats.failed) process.exitCode = 1;
};

const writeCatalog = async (bucket, manifest) => {
  const db = new Firestore(firebaseCredentials());
  const root = env("ARCHIVE_FIRESTORE_ROOT") || "subjects";
  const written = { subjects: 0, lectures: 0 };
  const skipped = [];

  const verified = [];
  await runPool(manifest.items, concurrency, async (item) => {
    try {
      await verifyOne(bucket, item);
      verified.push(item);
    } catch (error) {
      skipped.push({ destination: item.destination, error: error.message });
    }
  });

  const subjects = new Map();
  for (const item of verified) {
    if (!subjects.has(item.subject)) subjects.set(item.subject, []);
    subjects.get(item.subject).push(item);
  }

  for (const [subject, items] of subjects) {
    const subjectRef = db.collection(root).doc(slugify(subject));
    await subjectRef.set(
      {
        name: subject,
        lectureCount: items.length,
        totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
        updatedAt: Firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    written.subjects += 1;

    for (let i = 0; i < items.length; i += 400) {
      const batch = db.batch();
      for (const item of items.slice(i, i + 400)) {
        batch.set(
          subjectRef.collection("lectures").doc(item.lectureId),
          {
            title: item.title,
            subject: item.subject,
            order: item.order,
            topicNumber: item.topicNumber,
            storageBucket: bucket.name,
            storagePath: item.destination,
            fileName: item.destination.split("/").pop(),
            originalFileName: item.originalName,
            contentType: item.contentType,
            sizeBytes: item.bytes,
            r2Key: item.r2Key,
            sourceStatus: item.sourceStatus,
            uploadedAt: item.uploadedAt ? new Date(item.uploadedAt) : null,
            archivedAt: Firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        written.lectures += 1;
      }
      await batch.commit();
    }
  }
  console.log(JSON.stringify({ mode: "catalog", root, ...written, notWritten: skipped }, null, 2));
  if (skipped.length) process.exitCode = 1;
};

const verifyOne = async (bucket, item) => {
  const file = bucket.file(item.destination);
  const [exists] = await file.exists();
  if (!exists) throw new Error("missing in Firebase");
  const [meta] = await file.getMetadata();
  if (Number(meta.size) !== item.bytes) throw new Error(`size ${meta.size} != ${item.bytes}`);
  if (meta.metadata?.r2Key !== item.r2Key) throw new Error("r2Key metadata mismatch");
  return "verified";
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
