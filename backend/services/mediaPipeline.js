import fs from "fs";
import path from "path";
import { DATA_PATH } from "../config/path.js";
import { Lecture } from "../models/index.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { putObject } from "../utils/objectStorage.js";
import { packageLectureHls } from "../utils/hlsPackager.js";

const DEFAULT_LIMIT = 1;

export const markLecturePendingUpload = async (lecturePath) => {
  if (!lecturePath || !isObjectStorageEnabled()) return;
  const lecture = await Lecture.findOne({ where: { path: lecturePath } });
  if (!lecture) return;
  await lecture.update({
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
  });
};

const masterObjectKey = (lectureId, filePath) => {
  const ext = path.extname(filePath || ".mp4") || ".mp4";
  return `lectures/${lectureId}/master${ext}`;
};

export const processPendingMediaJobs = async (limit = DEFAULT_LIMIT) => {
  if (!isObjectStorageEnabled()) {
    return { processed: 0, reason: "storage_disabled" };
  }

  const pending = await Lecture.findAll({
    where: { mediaStatus: "pending" },
    limit,
    order: [["updatedAt", "ASC"]],
  });

  let processed = 0;
  for (const lecture of pending) {
    if (!lecture.path || !fs.existsSync(lecture.path)) {
      await lecture.update({
        mediaStatus: "failed",
        processingError: "Local master file missing",
      });
      continue;
    }

    await lecture.update({ mediaStatus: "processing", processingError: null });

    try {
      const key = masterObjectKey(lecture.id, lecture.path);
      const body = fs.createReadStream(lecture.path);
      await putObject(key, body, "video/mp4");

      const packed = await packageLectureHls(
        lecture.path,
        lecture.id,
        path.join(DATA_PATH, "media-work"),
      );

      await lecture.update({
        objectKey: key,
        hlsManifestKey: packed.hlsManifestKey,
        qualityMetadata: packed.qualityMetadata,
        mediaStatus: "ready",
        processingError: null,
      });
      processed += 1;
    } catch (error) {
      console.error("[media] upload failed:", error);
      await lecture.update({
        mediaStatus: "failed",
        processingError: error.message || "Upload failed",
      });
    }
  }

  return { processed, queued: pending.length };
};