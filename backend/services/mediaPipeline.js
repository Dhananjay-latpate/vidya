import crypto from "crypto";
import fs, { promises as fsp } from "fs";
import path from "path";
import { Op } from "sequelize";
import sequelize from "../config/database.js";
import { DATA_PATH } from "../config/path.js";
import { Lecture, Section } from "../models/index.js";
import { isObjectStorageEnabled } from "../config/features.js";
import {
  putObject,
  headObjectExists,
  downloadObjectToFile,
} from "../utils/objectStorage.js";
import { packageLectureHls } from "../utils/hlsPackager.js";
import { probeFormatDuration } from "../utils/transcode.js";
import {
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";
import { maybeDeleteLocalMaster } from "./localMasterCleanup.js";

const DEFAULT_LIMIT = 1;

const leaseMs = () =>
  Math.max(
    60_000,
    Number(process.env.MEDIA_JOB_LEASE_MS || 30 * 60 * 1000) || 30 * 60 * 1000,
  );

const workerIdentity = () =>
  process.env.RAILWAY_REPLICA_ID ||
  process.env.HOSTNAME ||
  process.env.MEDIA_WORKER_ID ||
  "worker";

export const markLecturePendingUpload = async (lecturePath) => {
  if (!lecturePath || !isObjectStorageEnabled()) return;
  const lecture = await Lecture.findOne({ where: { path: lecturePath } });
  if (!lecture) return;
  await lecture.update({
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
    mediaClaimToken: null,
    mediaClaimedAt: null,
  });
};

export const markLecturePendingById = async (lectureId, objectKey) => {
  if (!lectureId || !isObjectStorageEnabled()) return;
  const patch = {
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
    mediaClaimToken: null,
    mediaClaimedAt: null,
  };
  if (objectKey) patch.objectKey = objectKey;
  await Lecture.update(patch, { where: { id: lectureId } });
};

const masterObjectKey = (lectureId, filePath) => {
  const ext = path.extname(filePath || ".mp4") || ".mp4";
  return `lectures/${lectureId}/master${ext}`;
};

/** Re-queue processing rows whose lease expired (crashed worker). */
export const reclaimStaleMediaClaims = async () => {
  const cutoff = new Date(Date.now() - leaseMs());
  const [count] = await Lecture.update(
    {
      mediaStatus: "pending",
      mediaClaimToken: null,
      mediaClaimedAt: null,
      processingError: "Reclaimed after stale media lease",
    },
    {
      where: {
        mediaStatus: "processing",
        mediaClaimedAt: { [Op.lt]: cutoff },
      },
    },
  );
  return count;
};

/**
 * Atomically claim pending lectures for this worker.
 * Postgres: FOR UPDATE SKIP LOCKED. SQLite: optimistic compare-and-set.
 */
export const claimPendingLectures = async (limit = DEFAULT_LIMIT) => {
  const take = Math.max(1, Number(limit) || DEFAULT_LIMIT);
  const claimToken = `${workerIdentity()}:${crypto.randomUUID()}`;
  const now = new Date();
  const dialect = sequelize.getDialect();

  if (dialect === "postgres") {
    const [rows] = await sequelize.query(
      `
      WITH cte AS (
        SELECT id
        FROM "Lectures"
        WHERE "mediaStatus" = 'pending'
        ORDER BY "updatedAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT :limit
      )
      UPDATE "Lectures" AS l
      SET
        "mediaStatus" = 'processing',
        "mediaClaimToken" = :token,
        "mediaClaimedAt" = :now,
        "processingError" = NULL,
        "updatedAt" = :now
      FROM cte
      WHERE l.id = cte.id
      RETURNING l.*;
      `,
      {
        replacements: { limit: take, token: claimToken, now },
      },
    );
    return { lectures: rows || [], claimToken };
  }

  const pending = await Lecture.findAll({
    where: { mediaStatus: "pending" },
    limit: take,
    order: [["updatedAt", "ASC"]],
  });
  const lectures = [];
  for (const row of pending) {
    const [updated] = await Lecture.update(
      {
        mediaStatus: "processing",
        mediaClaimToken: claimToken,
        mediaClaimedAt: now,
        processingError: null,
      },
      { where: { id: row.id, mediaStatus: "pending" } },
    );
    if (updated === 1) {
      await row.reload();
      lectures.push(row);
    }
  }
  return { lectures, claimToken };
};

const processClaimedLecture = async (lecture) => {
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
    await Lecture.update(
      {
        mediaStatus: "failed",
        processingError: "Master video missing in cloud and on disk",
        mediaClaimToken: null,
        mediaClaimedAt: null,
      },
      { where: { id: lecture.id } },
    );
    return false;
  }

  try {
    const key = remoteKey;
    if (!hasRemoteMaster && localReady) {
      const body = fs.createReadStream(lecture.path);
      await putObject(key, body, "video/mp4");
    }

    let encodePath = lecture.path;
    if (!localReady || fs.statSync(lecture.path).size < 1024) {
      const ext = path.extname(key) || ".mp4";
      encodePath = path.join(
        DATA_PATH,
        "media-work",
        `${lecture.id}-master${ext}`,
      );
      await fsp.mkdir(path.dirname(encodePath), { recursive: true });
      await downloadObjectToFile(key, encodePath);
    }

    const packed = await packageLectureHls(
      encodePath,
      lecture.id,
      path.join(DATA_PATH, "media-work"),
    );

    const duration = await probeFormatDuration(encodePath);
    const previousMeta =
      (lecture.qualityMetadata &&
        typeof lecture.qualityMetadata === "object" &&
        lecture.qualityMetadata) ||
      {};
    const readyPatch = {
      objectKey: key,
      hlsManifestKey: packed.hlsManifestKey,
      qualityMetadata: {
        ...previousMeta,
        ...(packed.qualityMetadata || {}),
        archive: previousMeta.archive
          ? { ...previousMeta.archive, status: "ready" }
          : previousMeta.archive,
      },
      mediaStatus: "ready",
      processingError: null,
      mediaClaimToken: null,
      mediaClaimedAt: null,
    };
    if (duration > 0) {
      readyPatch.duration = duration;
    }
    await Lecture.update(readyPatch, { where: { id: lecture.id } });

    if (duration > 0 && lecture.SectionId) {
      await updateSectionDuration(lecture.SectionId);
      const section = await Section.findByPk(lecture.SectionId);
      if (section?.CourseId) {
        await updateCourseDuration(section.CourseId);
      }
    }
    const fresh = await Lecture.findByPk(lecture.id);
    if (fresh) await maybeDeleteLocalMaster(fresh);
    return true;
  } catch (error) {
    console.error("[media] upload failed:", error);
    await Lecture.update(
      {
        mediaStatus: "failed",
        processingError: error.message || "Upload failed",
        mediaClaimToken: null,
        mediaClaimedAt: null,
      },
      { where: { id: lecture.id } },
    );
    return false;
  }
};

export const processPendingMediaJobs = async (limit = DEFAULT_LIMIT) => {
  if (!isObjectStorageEnabled()) {
    return { processed: 0, reason: "storage_disabled" };
  }

  const reclaimed = await reclaimStaleMediaClaims();
  const { lectures } = await claimPendingLectures(limit);
  let processed = 0;
  for (const lecture of lectures) {
    const ok = await processClaimedLecture(lecture);
    if (ok) processed += 1;
  }

  return {
    processed,
    queued: lectures.length,
    reclaimed,
  };
};
