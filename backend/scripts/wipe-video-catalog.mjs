/**
 * Remove all video/catalog content for client handover.
 * Keeps Users, Server settings, sessions, and platform config.
 *
 *   CONFIRM_WIPE_CATALOG=true node backend/scripts/wipe-video-catalog.mjs
 */
import { rmSync, existsSync, readdirSync } from "fs";
import path from "path";
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import sequelize from "../config/database.js";
import {
  User,
  Server,
  Course,
  Lecture,
  CourseFolder,
} from "../models/index.js";
import { MEDIA_LIBRARY_PATH, DATA_PATH } from "../config/path.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import {
  countOnSequelize,
  formatCountTable,
} from "./catalogCounts.mjs";
const CONTENT_TABLES = [
  '"Announcements"',
  '"Enrollments"',
  '"CourseProgresses"',
  '"LectureProgresses"',
  '"DailyWatches"',
  '"TagsAndBookmarks"',
  '"PathFiles"',
  '"Lectures"',
  '"Sections"',
  '"Courses"',
  '"CourseInstructors"',
  '"CourseFolders"',
];

const emptyDirContents = (dirPath) => {
  if (!existsSync(dirPath)) return 0;
  let removed = 0;
  for (const name of readdirSync(dirPath)) {
    rmSync(path.join(dirPath, name), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
};

const buildStorageClient = () => {
  const config = storageConfig();
  const forcePathStyle =
    config.endpoint.includes("storageapi.dev") ||
    config.endpoint.includes("r2.cloudflarestorage.com") ||
    String(process.env.STORAGE_FORCE_PATH_STYLE || "").toLowerCase() === "true";
  return new S3Client({
    region: config.region || "auto",
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle,
  });
};

const deleteR2LecturesPrefix = async () => {
  if (!isObjectStorageEnabled()) {
    console.log("[r2] Object storage not configured — skip");
    return 0;
  }
  const config = storageConfig();
  const client = buildStorageClient();
  let deleted = 0;
  let token;
  do {
    const list = await client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: "lectures/",
        ContinuationToken: token,
      }),
    );
    const objects = (list.Contents || []).map((o) => ({ Key: o.Key }));
    if (objects.length) {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: config.bucket,
          Delete: { Objects: objects, Quiet: true },
        }),
      );
      deleted += objects.length;
    }
    token = list.IsTruncated ? list.NextContinuationToken : undefined;
  } while (token);
  console.log(`[r2] Deleted ${deleted} object(s) under lectures/`);
  return deleted;
};

const main = async () => {
  if (process.env.CONFIRM_WIPE_CATALOG !== "true") {
    console.error(
      "Refusing run: set CONFIRM_WIPE_CATALOG=true to wipe all video catalog content.",
    );
    process.exit(1);
  }

  await sequelize.authenticate();

  const before = await countOnSequelize(sequelize, "postgres");
  console.log("Before wipe:");
  console.log(formatCountTable(before));
  console.log(
    `courses=${await Course.count()} lectures=${await Lecture.count()} folders=${await CourseFolder.count()} users=${await User.count()}`,
  );

  await sequelize.query(
    `TRUNCATE ${CONTENT_TABLES.join(", ")} CASCADE`,
  );
  console.log("Postgres catalog content tables truncated (users/servers kept)");

  await User.update({ featuredCourse: null }, { where: {} });
  await Server.update(
    {
      scanTrigger: "disabled",
      scanIntervalValue: 0,
      lastScanAt: null,
    },
    { where: {} },
  );
  console.log("Disabled library scans; cleared featured course pointers");

  const mediaRemoved = emptyDirContents(MEDIA_LIBRARY_PATH);
  console.log(
    `[disk] Cleared ${mediaRemoved} top-level entries under ${MEDIA_LIBRARY_PATH}`,
  );

  const cachePath = path.join(DATA_PATH, "transcode-cache");
  const cacheRemoved = emptyDirContents(cachePath);
  if (cacheRemoved) {
    console.log(`[disk] Cleared transcode-cache (${cacheRemoved} entries)`);
  }

  await deleteR2LecturesPrefix();

  const after = await countOnSequelize(sequelize, "postgres");
  console.log("\nAfter wipe:");
  console.log(formatCountTable(after));
  console.log(
    `courses=${await Course.count()} lectures=${await Lecture.count()} folders=${await CourseFolder.count()} users=${await User.count()}`,
  );
};

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => sequelize.close());