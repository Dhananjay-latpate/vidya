#!/usr/bin/env node
/**
 * Publish teacher-uploaded lectures from R2 into a CourseHub (Firebase) course.
 *
 * Input is a source.json with the catalog rows and signed R2 download links
 * (see exporter.md). No R2 or database credentials are needed here.
 *
 *   node publish.mjs plan       Select lessons, probe durations, write plan.json.
 *   node publish.mjs upload     Stream each video into Firebase Storage (resumable, idempotent).
 *   node publish.mjs firestore  Write lesson docs and the course doc (only for uploaded files).
 *   node publish.mjs verify     Check Storage objects, Firestore docs and that the video URL plays.
 *   node publish.mjs all        plan + upload + firestore + verify.
 *
 * Never deletes anything. The course is created as a draft unless COURSE_STATUS=published.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { Storage } from "@google-cloud/storage";
import { GoogleAuth, OAuth2Client } from "google-auth-library";
import {
  buildLessons,
  decodeFields,
  durationMinutes,
  encodeFields,
  parseLimits,
  runPool,
  withRetry,
} from "./lib.mjs";

const execFileAsync = promisify(execFile);
const env = (name, fallback = "") => String(process.env[name] ?? "").trim() || fallback;

const mode = process.argv[2] || "plan";
const projectId = env("FIREBASE_PROJECT_ID");
const bucketName = env("FIREBASE_STORAGE_BUCKET", projectId && `${projectId}.firebasestorage.app`);
const databaseId = env("FIRESTORE_DATABASE_ID", "(default)");
const courseId = env("COURSE_ID", "history_economics_teacher_batch");
const instructorId = env("INSTRUCTOR_ID");
const courseStatus = env("COURSE_STATUS", "draft");
const concurrency = Number(env("CONCURRENCY", "2"));
const limits = parseLimits(env("LIMITS"));
const orderOffset = Number(env("ORDER_OFFSET", "0"));
const freePreview = env("FREE_PREVIEW", "false") === "true";
const sourcePath = env("SOURCE_FILE", "source.json");
const planPath = env("PLAN_FILE", "plan.json");

if (!projectId || !instructorId) {
  throw new Error("FIREBASE_PROJECT_ID and INSTRUCTOR_ID are required");
}
if (!["draft", "published"].includes(courseStatus)) {
  throw new Error("COURSE_STATUS must be draft or published");
}

const SCOPES = ["https://www.googleapis.com/auth/cloud-platform"];
const authClient = () => {
  const json = env("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (json) {
    const credentials = JSON.parse(
      json.startsWith("{") ? json : Buffer.from(json, "base64").toString("utf8"),
    );
    return new GoogleAuth({ credentials, projectId, scopes: SCOPES });
  }
  const client = new OAuth2Client(env("GOOGLE_OAUTH_CLIENT_ID"), env("GOOGLE_OAUTH_CLIENT_SECRET"));
  client.setCredentials({ refresh_token: env("GOOGLE_REFRESH_TOKEN") });
  return client;
};
const auth = authClient();
const accessToken = async () => {
  const token = await auth.getAccessToken();
  return typeof token === "string" ? token : token.token;
};

const bucket = new Storage({ projectId, authClient: auth }).bucket(bucketName);

const docsBase = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
const firestore = async (method, path, body) => {
  const response = await fetch(`${docsBase}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 404) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(`Firestore ${method} ${path}: ${JSON.stringify(data.error)}`);
  return data;
};
const docName = (path) => `projects/${projectId}/databases/${databaseId}/documents/${path}`;

const probeSeconds = async (url) => {
  const { stdout } = await execFileAsync(
    env("FFPROBE_PATH", "ffprobe"),
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", url],
    { timeout: 120_000 },
  );
  return Number(stdout.trim());
};

const loadPlan = () => JSON.parse(fs.readFileSync(planPath, "utf8"));

const plan = async () => {
  const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
  const result = buildLessons(source, { courseId, instructorId, bucket: bucketName, limits, orderOffset });
  const cache = fs.existsSync("durations.json") ? JSON.parse(fs.readFileSync("durations.json", "utf8")) : {};
  await runPool(result.items, concurrency, async (item) => {
    if (!cache[item.r2Key]) {
      cache[item.r2Key] = await withRetry(() => probeSeconds(item.url), { attempts: 2, baseMs: 1000 });
    }
    item.durationSeconds = cache[item.r2Key];
    item.durationMinutes = durationMinutes(cache[item.r2Key]);
  });
  fs.writeFileSync("durations.json", JSON.stringify(cache, null, 1));
  fs.writeFileSync(planPath, JSON.stringify(result, null, 1), { mode: 0o600 });
  console.log(
    JSON.stringify(
      {
        courseId,
        status: courseStatus,
        lessons: result.items.length,
        size: `${(result.totalBytes / 1e9).toFixed(2)} GB`,
        availableInSource: result.available,
        notPublished: { unsorted: result.unsorted.map((u) => u.title), superseded: result.superseded.length },
      },
      null,
      2,
    ),
  );
  for (const item of result.items) {
    console.log(`${item.lessonId}  #${item.orderIndex}  ${item.sectionName}  ${item.durationMinutes} min  ${item.title}`);
  }
};

const uploadOne = async (item) => {
  const file = bucket.file(item.storagePath);
  const [exists] = await file.exists();
  if (exists) {
    const [meta] = await file.getMetadata();
    if (
      Number(meta.size) === item.bytes &&
      meta.metadata?.firebaseStorageDownloadTokens === item.downloadToken
    ) {
      return "skipped";
    }
  }
  await withRetry(
    async () => {
      const response = await fetch(item.url);
      if (!response.ok || !response.body) throw new Error(`download failed (${response.status})`);
      const length = Number(response.headers.get("content-length"));
      if (length && length !== item.bytes) throw new Error(`source size ${length} != ${item.bytes}`);
      await pipeline(
        Readable.fromWeb(response.body),
        file.createWriteStream({
          resumable: true,
          validation: "crc32c",
          contentType: item.contentType,
          metadata: {
            metadata: {
              firebaseStorageDownloadTokens: item.downloadToken,
              lectureId: item.lectureId,
              r2Key: item.r2Key,
            },
          },
        }),
      );
    },
    { onRetry: (error, attempt) => console.warn(`retry ${attempt} ${item.lessonId}: ${error.message}`) },
  );
  const [meta] = await file.getMetadata();
  if (Number(meta.size) !== item.bytes) {
    throw new Error(`size mismatch for ${item.lessonId}: ${meta.size} != ${item.bytes}`);
  }
  return "uploaded";
};

const upload = async () => {
  const { items } = loadPlan();
  const stats = { uploaded: 0, skipped: 0, failed: 0 };
  const failures = [];
  await runPool(items, concurrency, async (item, index) => {
    const started = Date.now();
    try {
      const result = await uploadOne(item);
      stats[result] += 1;
      console.log(`[${index + 1}/${items.length}] ${result} ${item.lessonId} (${Math.round((Date.now() - started) / 1000)}s)`);
    } catch (error) {
      stats.failed += 1;
      failures.push({ lessonId: item.lessonId, error: error.message });
      console.error(`[${index + 1}/${items.length}] FAILED ${item.lessonId}: ${error.message}`);
    }
  });
  console.log(JSON.stringify({ mode: "upload", ...stats, failures }, null, 2));
  if (stats.failed) process.exitCode = 1;
};

const storageOk = async (item) => {
  const file = bucket.file(item.storagePath);
  const [exists] = await file.exists();
  if (!exists) return "missing in Storage";
  const [meta] = await file.getMetadata();
  if (Number(meta.size) !== item.bytes) return `size ${meta.size} != ${item.bytes}`;
  if (meta.metadata?.firebaseStorageDownloadTokens !== item.downloadToken) return "download token missing";
  return null;
};

const firestoreStep = async () => {
  const { items } = loadPlan();
  const now = new Date();
  const written = [];
  const skipped = [];
  const course = await firestore("GET", `/courses/${courseId}`);
  const lessonStatus = course ? decodeFields(course.fields).status : courseStatus;

  for (const item of items) {
    const problem = await storageOk(item);
    if (problem) {
      skipped.push({ lessonId: item.lessonId, problem });
      continue;
    }
    const path = `courses/${courseId}/lessons/${item.lessonId}`;
    const existing = await firestore("GET", `/courses/${courseId}/lessons/${item.lessonId}`);
    const createdAt = existing ? new Date(decodeFields(existing.fields).createdAt) : now;
    const fields = {
      courseId,
      courseStatus: lessonStatus,
      instructorId,
      sectionName: item.sectionName,
      orderIndex: item.orderIndex,
      title: item.title,
      summary: item.summary,
      videoUrl: item.videoUrl,
      sourceType: "uploaded",
      storagePath: item.storagePath,
      fileName: item.fileName,
      fileSizeBytes: item.bytes,
      durationMinutes: item.durationMinutes,
      freePreview,
      createdAt,
      updatedAt: now,
    };
    await firestore("POST", ":commit", {
      writes: [{ update: { name: docName(path), fields: encodeFields(fields) } }],
    });
    written.push(item.lessonId);
  }

  const lessons = await firestore("GET", `/courses/${courseId}/lessons?pageSize=500`);
  const docs = (lessons?.documents || []).map((doc) => decodeFields(doc.fields));
  const stats = {
    lessonCount: docs.length,
    totalDurationMinutes: docs.reduce((sum, d) => sum + (d.durationMinutes || 0), 0),
    updatedAt: now,
  };

  if (!course) {
    const sections = [...new Set(docs.sort((a, b) => a.orderIndex - b.orderIndex).map((d) => d.sectionName))];
    const fields = {
      title: env("COURSE_TITLE", "History & Economics – Teacher Lecture Batch"),
      subtitle: env("COURSE_SUBTITLE", "Teacher-uploaded History and Economics lectures"),
      description: env(
        "COURSE_DESCRIPTION",
        "Lectures uploaded by teachers through the upload portal: History topics 1–27 and the Economics series.",
      ),
      subjectId: env("SUBJECT_ID", "eklavya_batch"),
      subjectName: env("SUBJECT_NAME", "Eklavya Fastrack"),
      instructorId,
      instructorName: env("INSTRUCTOR_NAME", "Ildacf"),
      level: "Beginner",
      status: courseStatus,
      thumbnailKey: env("THUMBNAIL_KEY", "economics"),
      enrolledCount: 0,
      maxCapacity: 5000,
      featured: false,
      createdAt: now,
      sections,
      ...stats,
    };
    await firestore("POST", ":commit", {
      writes: [{ update: { name: docName(`courses/${courseId}`), fields: encodeFields(fields) } }],
    });
  } else {
    await firestore("POST", ":commit", {
      writes: [
        {
          update: { name: docName(`courses/${courseId}`), fields: encodeFields(stats) },
          updateMask: { fieldPaths: Object.keys(stats) },
        },
      ],
    });
  }
  console.log(JSON.stringify({ mode: "firestore", course: courseId, status: lessonStatus, written, notWritten: skipped, ...stats }, null, 2));
  if (skipped.length) process.exitCode = 1;
};

const verify = async () => {
  const { items } = loadPlan();
  const problems = [];
  await runPool(items, concurrency, async (item) => {
    const problem = await storageOk(item);
    if (problem) return problems.push({ lessonId: item.lessonId, problem });
    const doc = await firestore("GET", `/courses/${courseId}/lessons/${item.lessonId}`);
    if (!doc) return problems.push({ lessonId: item.lessonId, problem: "missing Firestore lesson" });
    const fields = decodeFields(doc.fields);
    if (fields.videoUrl !== item.videoUrl || fields.storagePath !== item.storagePath) {
      return problems.push({ lessonId: item.lessonId, problem: "Firestore fields differ from plan" });
    }
    const probe = await fetch(item.videoUrl, { headers: { Range: "bytes=0-1023" } });
    if (![200, 206].includes(probe.status)) {
      return problems.push({ lessonId: item.lessonId, problem: `video URL returned ${probe.status}` });
    }
    return undefined;
  });
  const course = await firestore("GET", `/courses/${courseId}`);
  if (!course) problems.push({ lessonId: "-", problem: "course document missing" });
  console.log(JSON.stringify({ mode: "verify", checked: items.length, ok: items.length - problems.length, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

const main = async () => {
  if (mode === "plan") return plan();
  if (mode === "upload") return upload();
  if (mode === "firestore") return firestoreStep();
  if (mode === "verify") return verify();
  if (mode === "all") {
    await plan();
    await upload();
    if (!process.exitCode) await firestoreStep();
    if (!process.exitCode) await verify();
    return undefined;
  }
  throw new Error(`Unknown mode ${mode}`);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
