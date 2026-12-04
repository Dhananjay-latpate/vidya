import { rmSync, existsSync, readdirSync } from "fs";
import path from "path";
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import sequelize from "../config/database.js";
import { User, Server, Course, Lecture, CourseFolder } from "../models/index.js";
import { MEDIA_LIBRARY_PATH, DATA_PATH } from "../config/path.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { countOnSequelize, formatCountTable } from "../scripts/catalogCounts.mjs";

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
    return { skipped: true, deleted: 0 };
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
  return { skipped: false, deleted };
};

/** @returns {Promise<Record<string, unknown>>} */
export const wipeVideoCatalog = async () => {
  const dialect = sequelize.getDialect();
  const before = await countOnSequelize(sequelize, dialect);
  const beforeSummary = {
    courses: await Course.count(),
    lectures: await Lecture.count(),
    folders: await CourseFolder.count(),
    users: await User.count(),
  };

  await sequelize.query(`TRUNCATE ${CONTENT_TABLES.join(", ")} CASCADE`);

  await User.update({ featuredCourse: null }, { where: {} });
  await Server.update(
    {
      scanTrigger: "disabled",
      scanIntervalValue: 0,
      lastScanAt: null,
    },
    { where: {} },
  );

  const mediaRemoved = emptyDirContents(MEDIA_LIBRARY_PATH);
  const cachePath = path.join(DATA_PATH, "transcode-cache");
  const cacheRemoved = emptyDirContents(cachePath);
  const r2 = await deleteR2LecturesPrefix();

  const after = await countOnSequelize(sequelize, dialect);
  const afterSummary = {
    courses: await Course.count(),
    lectures: await Lecture.count(),
    folders: await CourseFolder.count(),
    users: await User.count(),
  };

  return {
    before: { summary: beforeSummary, counts: before },
    after: { summary: afterSummary, counts: after },
    countsTableBefore: formatCountTable(before),
    countsTableAfter: formatCountTable(after),
    disk: {
      mediaLibraryPath: MEDIA_LIBRARY_PATH,
      mediaTopLevelRemoved: mediaRemoved,
      transcodeCacheRemoved: cacheRemoved,
    },
    r2,
  };
};