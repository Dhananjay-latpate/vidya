#!/usr/bin/env node
/**
 * Bulk pen-drive / local folder → Cloudflare R2 ingest for VIDYA.
 *
 * Usage:
 *   npm run ingest:bulk -w backend -- \
 *     --api-url https://YOUR-APP.up.railway.app \
 *     --course-id <uuid> \
 *     --source /Volumes/PENDRIVE/lectures \
 *     --mode full
 */
import path from "path";
import { promises as fsp } from "fs";
import { DATA_PATH } from "../config/path.js";
import { isObjectStorageEnabled } from "../config/features.js";
import {
  scanVideoFiles,
  loadIngestState,
  saveIngestState,
  formatBytes,
} from "../utils/bulkIngestScan.js";
import {
  loginStudio,
  ensureSectionId,
  ingestLocalFile,
} from "../utils/bulkIngestClient.js";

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
  const token = await loginStudio(args.apiUrl, args.username, args.password);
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
      const result = await ingestLocalFile({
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
