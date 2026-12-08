#!/usr/bin/env node
/**
 * Google Drive lecture links → Cloudflare R2 via VIDYA studio ingest pipeline.
 *
 * For anyone-with-link shares (like Teaching material already shared):
 *   downloads through Drive's public export + virus-scan confirm flow.
 *
 * For private Drive files:
 *   set GOOGLE_APPLICATION_CREDENTIALS (service account JSON) and share each
 *   file/folder with the service account email, or set GOOGLE_ACCESS_TOKEN.
 *
 * Usage:
 *   npm run ingest:drive -w backend -- \
 *     --api-url https://YOUR-APP.up.railway.app \
 *     --course-id <uuid> \
 *     --url 'https://drive.google.com/file/d/FILE_ID/view?usp=sharing' \
 *     --mode full
 *
 *   npm run ingest:drive -w backend -- \
 *     --api-url https://YOUR-APP.up.railway.app \
 *     --course-id <uuid> \
 *     --links ./drive-links.txt \
 *     --mode master
 */
import path from "path";
import { promises as fsp } from "fs";
import { DATA_PATH } from "../config/path.js";
import { isObjectStorageEnabled } from "../config/features.js";
import {
  loadIngestState,
  saveIngestState,
  formatBytes,
} from "../utils/bulkIngestScan.js";
import {
  loginStudio,
  ingestLocalFile,
} from "../utils/bulkIngestClient.js";
import {
  parseDriveFileId,
  parseDriveLinksFile,
  downloadDriveLecture,
  driveEntryToIngestFile,
  resolveGoogleAccessToken,
} from "../utils/googleDrive.js";

const printUsage = () => {
  console.log(`VIDYA Google Drive → R2 ingest

Required:
  --api-url <url>         VIDYA backend base URL
  --course-id <uuid>      Target studio course id
  --url <drive-url>       One Drive share link (repeatable)
  OR --links <file>       Text file: one URL per line (optional title|url)

Auth (or env VIDYA_USERNAME / VIDYA_PASSWORD):
  --username <name>
  --password <pass>

Google access (optional — needed for private files):
  GOOGLE_APPLICATION_CREDENTIALS=/path/sa.json
  or GOOGLE_SERVICE_ACCOUNT_JSON='{...}'
  or GOOGLE_ACCESS_TOKEN=ya29...

Optional:
  --section-id <uuid>     Target section
  --mode master|full      master queues Railway encode; full = local HLS (recommended)
  --work-dir <path>       Temp download/encode dir
  --state <path>          Resume state (default under work-dir)
  --keep-download         Keep temp Drive downloads after upload
  --part-size <bytes>     Multipart part size (default 16MB)
  --limit <n>             Process only first N links
  --dry-run               Parse links / probe metadata only
  --help
`);
};

const parseArgs = (argv) => {
  const out = {
    apiUrl: process.env.VIDYA_API_URL || "",
    courseId: "",
    urls: [],
    linksFile: "",
    sectionId: "",
    username: process.env.VIDYA_USERNAME || "",
    password: process.env.VIDYA_PASSWORD || "",
    mode: "master",
    workDir: "",
    state: "",
    keepDownload: false,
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
      case "--url":
        out.urls.push(next());
        break;
      case "--links":
        out.linksFile = next();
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
      case "--work-dir":
        out.workDir = next();
        break;
      case "--state":
        out.state = next();
        break;
      case "--keep-download":
        out.keepDownload = true;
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

const collectEntries = async (args) => {
  const entries = [];
  for (const url of args.urls) {
    const fileId = parseDriveFileId(url);
    if (!fileId) throw new Error(`Could not parse Drive file id from: ${url}`);
    entries.push({ fileId, url, title: null });
  }
  if (args.linksFile) {
    const fromFile = await parseDriveLinksFile(args.linksFile);
    entries.push(...fromFile);
  }
  return args.limit > 0 ? entries.slice(0, args.limit) : entries;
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

  if (!args.apiUrl || !args.courseId || (!args.urls.length && !args.linksFile)) {
    console.error("Missing --api-url, --course-id, and --url/--links");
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

  const entries = await collectEntries(args);
  if (!entries.length) {
    console.error("No Drive links found");
    process.exit(1);
  }

  const accessToken = await resolveGoogleAccessToken();
  console.log(
    `Drive links: ${entries.length} | Google API auth: ${accessToken ? "yes" : "no (public share download)"}`,
  );
  console.log(`Mode: ${args.mode} | course: ${args.courseId}`);

  if (args.dryRun) {
    for (const entry of entries) {
      console.log(`- ${entry.fileId} ${entry.title || ""} ${entry.url || ""}`.trim());
    }
    process.exit(0);
  }

  const workDir =
    args.workDir || path.join(DATA_PATH, "drive-ingest-work");
  await fsp.mkdir(workDir, { recursive: true });
  const statePath =
    args.state || path.join(workDir, ".vidya-drive-ingest-state.json");
  const state = await loadIngestState(statePath);
  const token = await loginStudio(args.apiUrl, args.username, args.password);
  const encodeRoot = path.join(workDir, "hls");

  let ok = 0;
  let skipped = 0;
  let failed = 0;

  for (const entry of entries) {
    const stateKey = entry.fileId;
    if (state.completed[stateKey]?.lectureId) {
      console.log(
        `skip (done): ${stateKey} → ${state.completed[stateKey].lectureId}`,
      );
      skipped += 1;
      continue;
    }

    const destPath = path.join(workDir, "downloads", `${entry.fileId}.bin`);
    try {
      console.log(`\n↓ Drive ${entry.fileId}`);
      const downloaded = await downloadDriveLecture(entry.fileId, destPath, {
        accessToken,
        allowSharedFallback: true,
      });
      console.log(
        `  downloaded ${downloaded.filename} (${formatBytes(downloaded.size)})`,
      );

      const file = driveEntryToIngestFile(entry, downloaded);
      // normalize extension on disk for ffmpeg / content-type
      const finalPath = path.join(
        workDir,
        "downloads",
        `${entry.fileId}${file.ext || ".mp4"}`,
      );
      if (finalPath !== downloaded.destPath) {
        await fsp.rename(downloaded.destPath, finalPath);
        file.absolutePath = finalPath;
      }

      const result = await ingestLocalFile({
        apiUrl: args.apiUrl,
        token,
        courseId: args.courseId,
        sectionId: args.sectionId || undefined,
        file,
        mode: args.mode,
        partSize: args.partSize,
        workRoot: encodeRoot,
      });

      state.completed[stateKey] = {
        lectureId: result.lectureId,
        mediaStatus: result.mediaStatus,
        filename: file.filename,
        size: file.size,
        finishedAt: new Date().toISOString(),
      };
      delete state.failed[stateKey];
      await saveIngestState(statePath, state);
      console.log(`  ✓ ${result.mediaStatus}`);
      ok += 1;

      if (!args.keepDownload) {
        await fsp.unlink(file.absolutePath).catch(() => {});
      }
    } catch (error) {
      failed += 1;
      state.failed[stateKey] = {
        message: error.message,
        at: new Date().toISOString(),
      };
      await saveIngestState(statePath, state);
      console.error(`  ✗ ${entry.fileId}: ${error.message}`);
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
