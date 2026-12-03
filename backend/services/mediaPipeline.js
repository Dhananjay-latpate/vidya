import fs, { promises as fsp } from "fs";
import path from "path";
import { DATA_PATH } from "../config/path.js";
import { Lecture, Section } from "../models/index.js";
import { isObjectStorageEnabled } from "../config/features.js";
import {
  putObject,
  headObjectExists,
  downloadObjectToFile,
  getSignedObjectUrl,
} from "../utils/objectStorage.js";
import {
  dispatchBurstEncode,
  shouldRunLocalMediaEncoder,
} from "./mediaEncodeDispatch.js";
import { packageLectureHls } from "../utils/hlsPackager.js";
import { probeFormatDuration } from "../utils/transcode.js";
import {
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";
import { maybeDeleteLocalMaster } from "./localMasterCleanup.js";

const DEFAULT_LIMIT = 1;

export const markLecturePendingById = async (lectureId, objectKey) => {
  if (!lectureId || !isObjectStorageEnabled()) return;
  const patch = {
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
  };
  if (objectKey) patch.objectKey = objectKey;
  await Lecture.update(patch, { where: { id: lectureId } });
  await dispatchBurstEncode({
    lectureId,
    objectKey: objectKey || null,
    trigger: "pending",
  });
};

export const markLecturePendingUpload = async (lecturePath) => {
  if (!lecturePath || !isObjectStorageEnabled()) return;
  const lecture = await Lecture.findOne({ where: { path: lecturePath } });
  if (!lecture) return;
  await lecture.update({
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
  });
  await dispatchBurstEncode({
    lectureId: lecture.id,
    objectKey: lecture.objectKey,
    trigger: "pending",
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
  if (!shouldRunLocalMediaEncoder()) {
    return { processed: 0, queued: 0, reason: "gpu_burst_dispatch" };
  }

  const pending = await Lecture.findAll({
    where: { mediaStatus: "pending" },
    limit,
    order: [["updatedAt", "ASC"]],
  });

  let processed = 0;
  for (const lecture of pending) {
    const remoteKey =
      lecture.objectKey || masterObjectKey(lecture.id, lecture.path);
    const hasRemoteMaster = remoteKey
      ? await headObjectExists(remoteKey)
      : false;
    const localReady =
      lecture.path &&
      fs.existsSync(lecture.path) &&
      fs.statSync(lecture.path).size > 0;

    if (!hasRemoteMaster && !localReady) {
      await lecture.update({
        mediaStatus: "failed",
        processingError: "Master video missing in cloud and on disk",
      });
      continue;
    }

    await lecture.update({ mediaStatus: "processing", processingError: null });

    try {
      const key = remoteKey;
      if (!hasRemoteMaster && localReady) {
        const body = fs.createReadStream(lecture.path);
        await putObject(key, body, "video/mp4");
      }

      const useRemoteMaster =
        String(process.env.MEDIA_ENCODE_FROM_R2_URL || "true").toLowerCase() !==
        "false";
      let encodePath = lecture.path;
      let downloadedMasterPath = null;

      if (!localReady || fs.statSync(lecture.path).size < 1024) {
        if (hasRemoteMaster && useRemoteMaster) {
          const ttl = Number(process.env.MEDIA_ENCODE_SIGN_TTL_SECONDS || 14_400);
          encodePath = await getSignedObjectUrl(key, ttl);
        } else {
          const ext = path.extname(key) || ".mp4";
          downloadedMasterPath = path.join(
            DATA_PATH,
            "media-work",
            `${lecture.id}-master${ext}`,
          );
          await fsp.mkdir(path.dirname(downloadedMasterPath), { recursive: true });
          await downloadObjectToFile(key, downloadedMasterPath);
          encodePath = downloadedMasterPath;
        }
      }

      const packed = await packageLectureHls(
        encodePath,
        lecture.id,
        path.join(DATA_PATH, "media-work"),
      );

      if (downloadedMasterPath) {
        await fsp.rm(downloadedMasterPath, { force: true }).catch(() => {});
      }

      const duration = await probeFormatDuration(encodePath);
      const readyPatch = {
        objectKey: key,
        hlsManifestKey: packed.hlsManifestKey,
        qualityMetadata: packed.qualityMetadata,
        mediaStatus: "ready",
        processingError: null,
      };
      if (duration > 0) {
        readyPatch.duration = duration;
      }
      await lecture.update(readyPatch);

      if (duration > 0 && lecture.SectionId) {
        await updateSectionDuration(lecture.SectionId);
        const section = await Section.findByPk(lecture.SectionId);
        if (section?.CourseId) {
          await updateCourseDuration(section.CourseId);
        }
      }
      await maybeDeleteLocalMaster(lecture);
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