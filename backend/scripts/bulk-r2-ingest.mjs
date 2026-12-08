#!/usr/bin/env node
/**
 * Bulk pen-drive / local folder → Cloudflare R2 ingest for VIDYA.
 *
 * Compatible with the studio catalog + media pipeline:
 *   1) POST /lectures/ingest/start  → creates Lecture + objectKey
 *   2) multipart upload master to R2 from this machine
 *   3) optional local HLS (--mode full)
 *   4) POST /lectures/ingest/finish → pending (worker) or ready
 *
 * Usage:
 *   npm run ingest:bulk -w backend -- \
 *     --api-url https://YOUR-APP.up.railway.app \
 *     --course-id <uuid> \
 *     --source /Volumes/PENDRIVE/lectures \
 *     --mode full
 *
 * Auth: VIDYA_USERNAME + VIDYA_PASSWORD (or --username/--password)
 * R2: same STORAGE_* / R2_* env vars as Railway
 */
import path from "path";
import { promises as fsp } from "fs";
import { DATA_PATH } from "../config/path.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { uploadLocalFileMultipart } from "../utils/objectStorage.js";
import { packageLectureHls } from "../utils/hlsPackager.js";
import { probeFormatDuration } from "../utils/transcode.js";
import {
  scanVideoFiles,
  loadIngestState,
  saveIngestState,
  formatBytes,
} from "../utils/bulkIngestScan.js";

const printUsage = () => {
  console.log(`VIDYA bulk R2 ingest (pen drive / local folder)

Required:
  --api-url <url>       VIDYA backend base URL
  --course-id <uuid>    Target studio course id
  --source <path>       Pen drive / folder with videos

Auth (or env VIDYA_USERNAME / VIDYA_PASSWORD):
  --username <name>
  --password <pass>

Optional:
  --section-id <uuid>   Default section (else first section / mapped subfolder)
  --mode master|full    master = R2 + media-worker encode (default)
                        full   = local HLS encode + mark ready (recommended for 60GB+)
  --map-subfolders      Create/use sections from first-level subfolder names
  --state <path>        Resume state file (default: .vidya-ingest-state.json in source)
  --part-size <bytes>   Multipart part size (default 16MB)
  --limit <n>           Process only first N files
  --dry-run             Scan and print plan only
  --help
`);
};

const parseArgs = (argv) => {
  const out = {
    apiUrl: process.env.VIDYA_API_URL || "",
    courseId: "",
    source: "",
    sectionId: "",
    username: process.env.VIDYA_USERNAME || "",
    password: process.env.VIDYA_PASSWORD || "",
    mode: "master",
    mapSubfolders: false,
    state: "",
    partSize: Number(process.env.STORAGE_UPLOAD_PART_BYTES || 16 * 1024 * 1024),
    limit: 0,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case "--help":
      case "-h":
        out.help = true;
        break;
      case "--api-url":
        out.apiUrl = next();
        break;
      case "--course-id":
        out.courseId = next();
        break;
      case "--source":
        out.source = next();
        break;
      case "--section-id":
        out.sectionId = next();
        break;
      case "--username":
        out.username = next();
        break;
      case "--password":
        out.password = next();
        break;
      case "--mode":
        out.mode = next();
        break;
      case "--map-subfolders":
        out.mapSubfolders = true;
        break;
      case "--state":
        out.state = next();
        break;
      case "--part-size":
        out.partSize = Number(next());
        break;
      case "--limit":
        out.limit = Number(next());
        break;
      case "--dry-run":
        out.dryRun = true;
        break;
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown argument: ${arg}`);
        }
    }
  }
  return out;
};

const apiFetch = async (baseUrl, token, method, route, body) => {
  const url = `${baseUrl.replace(/\/$/, "")}${route}`;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    const message =
      data?.message || data?.error || text || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

const login = async (apiUrl, username, password) => {
  const data = await apiFetch(apiUrl, "", "POST", "/api/auth/token", {
    username,
    password,
  });
  if (!data?.token) throw new Error("Login did not return a token");
  if (data.user?.role !== "admin" && data.user?.role !== "teacher") {
    throw new Error("Bulk ingest requires teacher or admin credentials");
  }
  return data.token;
};

const listCourses = async (apiUrl, token) =>
  apiFetch(apiUrl, token, "GET", "/api/studio/courses");

const ensureSectionId = async (apiUrl, token, courseId, sectionName, cache) => {
  const key = sectionName.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const { courses } = await listCourses(apiUrl, token);
  const course = courses?.find((row) => String(row.id) === String(courseId));
  if (!course) throw new Error(`Course ${courseId} not found in studio`);

  const existing = (course.sections || []).find(
    (section) =>
      section.cleanedName?.toLowerCase() === key ||
      section.originalName?.toLowerCase().includes(key),
  );
  if (existing) {
    cache.set(key, existing.id);
    return existing.id;
  }

  const created = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/sections`,
    { title: sectionName },
  );
  const refreshed = created?.course?.sections || [];
  const match =
    refreshed.find(
      (section) =>
        section.cleanedName?.toLowerCase() === key ||
        section.originalName?.toLowerCase().includes(key),
    ) || refreshed[refreshed.length - 1];
  if (!match?.id) {
    throw new Error(`Could not create section "${sectionName}"`);
  }
  cache.set(key, match.id);
  return match.id;
};

const progressLine = (label, progress) => {
  const pct = progress.total
    ? ((100 * progress.sent) / progress.total).toFixed(1)
    : "0.0";
  process.stdout.write(
    `\r  ${label}: ${pct}% (${formatBytes(progress.sent)} / ${formatBytes(progress.total)}) part ${progress.partNumber}/${progress.partCount}   `,
  );
};

const ingestOne = async ({
  apiUrl,
  token,
  courseId,
  sectionId,
  file,
  mode,
  partSize,
  workRoot,
}) => {
  const start = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/lectures/ingest/start`,
    {
      sectionId,
      title: file.title,
      originalFilename: file.filename,
      fileSize: file.size,
    },
  );

  console.log(
    `\n→ ${file.relativePath} (${formatBytes(file.size)}) → lecture ${start.lectureId}`,
  );

  await uploadLocalFileMultipart(start.objectKey, file.absolutePath, {
    contentType: start.contentType,
    partSize,
    onProgress: (progress) => progressLine("upload", progress),
  });
  process.stdout.write("\n");

  if (mode === "full") {
    console.log("  encoding HLS locally…");
    const packed = await packageLectureHls(
      file.absolutePath,
      start.lectureId,
      workRoot,
    );
    const duration = await probeFormatDuration(file.absolutePath);
    const finish = await apiFetch(
      apiUrl,
      token,
      "POST",
      `/api/studio/courses/${courseId}/lectures/ingest/finish`,
      {
        lectureId: start.lectureId,
        objectKey: start.objectKey,
        mode: "ready",
        hlsManifestKey: packed.hlsManifestKey,
        qualityMetadata: packed.qualityMetadata,
        duration,
      },
    );
    return { lectureId: start.lectureId, mediaStatus: finish.mediaStatus };
  }

  const finish = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/lectures/ingest/finish`,
    {
      lectureId: start.lectureId,
      objectKey: start.objectKey,
      mode: "master",
    },
  );
  return { lectureId: start.lectureId, mediaStatus: finish.mediaStatus };
};

const main = async () => {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    printUsage();
    process.exit(1);
  }

  if (args.help) {
    printUsage();
    process.exit(0);
  }

  if (!args.apiUrl || !args.courseId || !args.source) {
    console.error("Missing --api-url, --course-id, or --source");
    printUsage();
    process.exit(1);
  }
  if (!args.username || !args.password) {
    console.error("Set --username/--password or VIDYA_USERNAME/VIDYA_PASSWORD");
    process.exit(1);
  }
  if (!["master", "full"].includes(args.mode)) {
    console.error("--mode must be master or full");
    process.exit(1);
  }
  if (!isObjectStorageEnabled()) {
    console.error(
      "STORAGE_*/R2_* env vars are required on this machine (same as Railway)",
    );
    process.exit(1);
  }

  const sourceStat = await fsp.stat(args.source).catch(() => null);
  if (!sourceStat?.isDirectory()) {
    console.error(`Source is not a directory: ${args.source}`);
    process.exit(1);
  }

  let files = await scanVideoFiles(args.source, { recursive: true });
  if (args.limit > 0) files = files.slice(0, args.limit);

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  console.log(
    `Found ${files.length} video(s), ${formatBytes(totalBytes)} under ${path.resolve(args.source)}`,
  );
  console.log(`Mode: ${args.mode} | course: ${args.courseId}`);

  if (args.dryRun) {
    for (const file of files) {
      console.log(
        `- ${file.relativePath} (${formatBytes(file.size)}) title="${file.title}" sectionHint=${file.sectionHint || "-"}`,
      );
    }
    process.exit(0);
  }

  if (args.mode === "master" && totalBytes > 20 * 1024 * 1024 * 1024) {
    console.warn(
      "Warning: large batch with --mode master will re-download masters on Railway for HLS. Prefer --mode full on your machine.",
    );
  }

  const statePath =
    args.state || path.join(path.resolve(args.source), ".vidya-ingest-state.json");
  const state = await loadIngestState(statePath);
  const sectionCache = new Map();
  const token = await login(args.apiUrl, args.username, args.password);
  const workRoot = path.join(DATA_PATH, "bulk-ingest-work");
  await fsp.mkdir(workRoot, { recursive: true });

  let ok = 0;
  let skipped = 0;
  let failed = 0;

  for (const file of files) {
    const done = state.completed[file.relativePath];
    if (done?.lectureId) {
      console.log(`skip (done): ${file.relativePath} → ${done.lectureId}`);
      skipped += 1;
      continue;
    }

    let sectionId = args.sectionId || undefined;
    if (args.mapSubfolders && file.sectionHint) {
      sectionId = await ensureSectionId(
        args.apiUrl,
        token,
        args.courseId,
        file.sectionHint,
        sectionCache,
      );
    }

    try {
      const result = await ingestOne({
        apiUrl: args.apiUrl,
        token,
        courseId: args.courseId,
        sectionId,
        file,
        mode: args.mode,
        partSize: args.partSize,
        workRoot,
      });
      state.completed[file.relativePath] = {
        lectureId: result.lectureId,
        mediaStatus: result.mediaStatus,
        size: file.size,
        finishedAt: new Date().toISOString(),
      };
      delete state.failed[file.relativePath];
      await saveIngestState(statePath, state);
      console.log(`  ✓ ${result.mediaStatus}`);
      ok += 1;
    } catch (error) {
      failed += 1;
      state.failed[file.relativePath] = {
        message: error.message,
        at: new Date().toISOString(),
      };
      await saveIngestState(statePath, state);
      console.error(`  ✗ ${file.relativePath}: ${error.message}`);
    }
  }

  console.log(
    `\nDone. uploaded=${ok} skipped=${skipped} failed=${failed} state=${statePath}`,
  );
  if (failed) process.exit(1);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
