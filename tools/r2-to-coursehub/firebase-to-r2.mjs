#!/usr/bin/env node
/**
 * Move one section's videos from Firebase Storage to Cloudflare R2 and point the lessons at R2.
 * Used to stop paying Firebase download fees for lessons that were uploaded through the app.
 *
 *   SECTION="Current Affairs" node firebase-to-r2.mjs plan      List lessons that still stream from Firebase.
 *   SECTION="Current Affairs" node firebase-to-r2.mjs run       Copy to R2, verify, then switch videoUrl.
 *
 * Safe by design: the Firebase file is never deleted or changed, only `videoUrl` and `updatedAt` are
 * written (with an existing-document precondition), and every old link goes into a rollback file first.
 * Integrity: the R2 ETag of a single PUT is the MD5 of the bytes; it must equal the MD5 Firebase stores.
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import { Storage } from "@google-cloud/storage";
import { OAuth2Client } from "google-auth-library";
import {
  decodeFields,
  encodeFields,
  isDriveVideoUrl,
  isFirebaseVideoUrl,
  publicR2Url,
  r2KeyForLesson,
  runPool,
  withRetry,
} from "./lib.mjs";

const env = (name, fallback = "") => String(process.env[name] ?? "").trim() || fallback;
const mode = process.argv[2] || "plan";
const section = env("SECTION");
const includeDriveLinked = env("INCLUDE_DRIVE_LINKED") === "true";
// LINK=false copies and verifies only; lesson links are left untouched.
const link = env("LINK", "true") !== "false";
const courseId = env("COURSE_ID", "eklavya_mpsc_group_c");
const projectId = env("FIREBASE_PROJECT_ID");
const databaseId = env("FIRESTORE_DATABASE_ID", "(default)");
const bucketName = env("FIREBASE_STORAGE_BUCKET");
const r2Public = env("R2_PUBLIC_BASE");
const signerUrl = env("SIGNER_URL");
const signerSecret = env("SIGNER_SECRET");
const concurrency = Number(env("CONCURRENCY", "2"));
const rollbackFile = env("ROLLBACK_FILE", `rollback-${section.replace(/\W+/g, "_")}-${new Date().toISOString().slice(0, 10)}.json`);

if (!section || !projectId || !bucketName || !r2Public) {
  throw new Error("SECTION, FIREBASE_PROJECT_ID, FIREBASE_STORAGE_BUCKET and R2_PUBLIC_BASE are required");
}

const auth = new OAuth2Client(env("GOOGLE_OAUTH_CLIENT_ID"), env("GOOGLE_OAUTH_CLIENT_SECRET"));
auth.setCredentials({ refresh_token: env("GOOGLE_REFRESH_TOKEN") });
const bucket = new Storage({ projectId, authClient: auth }).bucket(bucketName);

const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
const docName = (path) => `projects/${projectId}/databases/${databaseId}/documents/${path}`;
const firestore = async (method, path, body) => {
  const token = (await auth.getAccessToken()).token;
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (response.status === 404) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(data.error)}`);
  return data;
};

const loadLessons = async () => {
  const list = await firestore("GET", `/courses/${courseId}/lessons?pageSize=500`);
  return (list?.documents || [])
    .map((d) => ({ id: d.name.split("/").pop(), ...decodeFields(d.fields) }))
    .filter(
      (l) =>
        (section === "*" || l.sectionName === section) &&
        l.storagePath &&
        (isFirebaseVideoUrl(l.videoUrl) || (includeDriveLinked && isDriveVideoUrl(l.videoUrl))),
    )
    .sort((a, b) => a.orderIndex - b.orderIndex);
};

const signUploads = async (items) => {
  const response = await fetch(`${signerUrl}/sign`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-signer-secret": signerSecret },
    body: JSON.stringify({ items }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`signer: ${data.message}`);
  return data.urls;
};

const md5HexFromGcs = (b64) => Buffer.from(b64, "base64").toString("hex");

const copyOne = async (lesson, uploadUrl, uploadType) => {
  const key = r2KeyForLesson(lesson.id, lesson.storagePath);
  const publicUrl = publicR2Url(r2Public, key);
  const file = bucket.file(lesson.storagePath);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size);
  if (lesson.fileSizeBytes && size !== lesson.fileSizeBytes) {
    throw new Error(`Firebase copy size ${size} differs from the lesson's recorded size ${lesson.fileSizeBytes}`);
  }
  if (!meta.md5Hash) throw new Error("Firebase object has no md5Hash to verify against");
  const wantEtag = md5HexFromGcs(meta.md5Hash);

  const existing = await fetch(publicUrl, { method: "HEAD" });
  const have =
    existing.status === 200 &&
    Number(existing.headers.get("content-length")) === size &&
    String(existing.headers.get("etag") || "").replace(/"/g, "") === wantEtag;

  if (!have) {
    await withRetry(
      async () => {
        const body = Readable.toWeb(file.createReadStream({ validation: "crc32c" }));
        const put = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": uploadType, "Content-Length": String(size) },
          body,
          duplex: "half",
        });
        if (!put.ok) throw new Error(`R2 PUT ${put.status}: ${(await put.text()).slice(0, 200)}`);
      },
      { onRetry: (error, attempt) => console.warn(`retry ${attempt} ${lesson.id}: ${error.message}`) },
    );
  }

  const head = await fetch(publicUrl, { method: "HEAD" });
  const gotEtag = String(head.headers.get("etag") || "").replace(/"/g, "");
  if (head.status !== 200 || Number(head.headers.get("content-length")) !== size) {
    throw new Error(`R2 object wrong size/status (${head.status}, ${head.headers.get("content-length")} vs ${size})`);
  }
  if (gotEtag !== wantEtag) throw new Error(`checksum mismatch (R2 ${gotEtag} vs Firebase ${wantEtag})`);
  const range = await fetch(publicUrl, { headers: { Range: "bytes=1000000-1001023" } });
  await range.arrayBuffer();
  if (range.status !== 206) throw new Error(`range request returned ${range.status}`);
  return { key, publicUrl, size, copied: !have };
};

const main = async () => {
  const lessons = await loadLessons();
  console.log(`${section}: ${lessons.length} lesson(s) to move${includeDriveLinked ? " (Firebase- or Drive-linked, with a Firebase copy)" : " (still streaming from Firebase)"}`);
  for (const l of lessons) console.log(`  ${l.id}  #${l.orderIndex}  ${l.durationMinutes} min  ${Math.round(l.fileSizeBytes / 1e6)} MB  ${l.title}`);
  if (mode === "plan" || !lessons.length) return;

  const items = lessons.map((l) => ({
    key: r2KeyForLesson(l.id, l.storagePath),
    contentType: /\.mkv$/i.test(l.storagePath) ? "video/x-matroska" : "video/mp4",
  }));
  const urls = await signUploads(items);

  const results = [];
  const failures = [];
  await runPool(lessons, concurrency, async (lesson, index) => {
    const started = Date.now();
    try {
      const r = await copyOne(lesson, urls[items[index].key], items[index].contentType);
      results.push({ id: lesson.id, title: lesson.title, oldVideoUrl: lesson.videoUrl, newVideoUrl: r.publicUrl });
      console.log(`[${index + 1}/${lessons.length}] ${r.copied ? "copied" : "already in R2"} + verified ${lesson.id} (${Math.round((Date.now() - started) / 1000)}s)`);
    } catch (error) {
      failures.push({ id: lesson.id, error: error.message });
      console.error(`[${index + 1}/${lessons.length}] FAILED ${lesson.id}: ${error.message}`);
    }
  });

  if (!link) {
    console.log(JSON.stringify({ section, mode: "copy-only (links unchanged)", copiedAndVerified: results.length, failed: failures }, null, 2));
    if (failures.length) process.exitCode = 1;
    return;
  }

  fs.writeFileSync(rollbackFile, JSON.stringify(results, null, 1));
  console.log(`rollback file: ${rollbackFile} (${results.length} lessons)`);

  const now = new Date();
  for (const r of results) {
    await firestore("POST", ":commit", {
      writes: [
        {
          update: { name: docName(`courses/${courseId}/lessons/${r.id}`), fields: encodeFields({ videoUrl: r.newVideoUrl, updatedAt: now }) },
          updateMask: { fieldPaths: ["videoUrl", "updatedAt"] },
          currentDocument: { exists: true },
        },
      ],
    });
  }

  let bad = 0;
  for (const r of results) {
    const doc = decodeFields((await firestore("GET", `/courses/${courseId}/lessons/${r.id}`)).fields);
    const probe = await fetch(doc.videoUrl, { headers: { Range: "bytes=0-1023" } });
    await probe.arrayBuffer();
    if (doc.videoUrl !== r.newVideoUrl || ![200, 206].includes(probe.status)) bad += 1;
  }
  console.log(JSON.stringify({ section, switched: results.length, failed: failures, readbackProblems: bad }, null, 2));
  if (failures.length || bad) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
