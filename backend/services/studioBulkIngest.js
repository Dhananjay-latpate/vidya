import fs from "fs";
import { Course, Lecture, Section } from "../models/index.js";
import {
  syncCourseDirectory,
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { headObjectExists } from "../utils/objectStorage.js";
import { markLecturePendingById } from "./mediaPipeline.js";
import {
  ensureStudioCourseFolder,
  masterObjectKey,
  resolveUploadTarget,
} from "./studioDirectUpload.js";

const contentTypeForExt = (ext) => {
  switch (String(ext || "").toLowerCase()) {
    case ".mov":
      return "video/quicktime";
    case ".mkv":
      return "video/x-matroska";
    case ".webm":
      return "video/webm";
    case ".avi":
      return "video/x-msvideo";
    default:
      return "video/mp4";
  }
};

/**
 * Register a lecture for local/pen-drive ingest (no browser multipart URLs).
 * Client uploads bytes directly to R2 with STORAGE_* credentials, then calls finish.
 */
export const startStudioBulkIngest = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res.status(400).json({
        message: "Object storage is not configured — cannot bulk ingest to R2",
      });
    }

    const target = await resolveUploadTarget(
      req.params.courseId,
      req.body,
      req.user,
    );

    await fs.promises.writeFile(target.savedPath, Buffer.alloc(0));

    const folder = await ensureStudioCourseFolder();
    await syncCourseDirectory(target.course.directory, folder.id);

    const lecture = await Lecture.findOne({ where: { path: target.savedPath } });
    if (!lecture) {
      return res
        .status(500)
        .json({ message: "Could not register lecture in catalog" });
    }

    const objectKey = masterObjectKey(lecture.id, target.safeExt);
    await lecture.update({
      mediaStatus: "uploading",
      storageProvider: "s3",
      objectKey,
      processingError: null,
      duration: 0,
    });

    res.status(201).json({
      mode: "r2-bulk-ingest",
      lectureId: lecture.id,
      objectKey,
      contentType: contentTypeForExt(target.safeExt),
      filename: target.filename,
      sectionId: target.section.id,
      message:
        "Upload the master object to R2 with local credentials, then call ingest/finish",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[studio-bulk-ingest] start:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not start bulk ingest" });
  }
};

/**
 * After local R2 upload (and optional local HLS), mark the lecture pending or ready.
 */
export const finishStudioBulkIngest = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res.status(400).json({ message: "Object storage is not configured" });
    }

    const {
      lectureId,
      objectKey,
      mode = "master",
      hlsManifestKey,
      qualityMetadata,
      duration,
    } = req.body || {};

    if (!lectureId || !objectKey) {
      return res.status(400).json({ message: "lectureId and objectKey are required" });
    }
    if (!["master", "ready"].includes(mode)) {
      return res.status(400).json({ message: "mode must be master or ready" });
    }
    if (mode === "ready" && !hlsManifestKey) {
      return res.status(400).json({
        message: "hlsManifestKey is required when mode=ready",
      });
    }

    const lecture = await Lecture.findByPk(lectureId, {
      include: [
        {
          model: Section,
          as: "section",
          include: [{ model: Course, as: "course" }],
        },
      ],
    });

    const course = lecture?.section?.course;
    if (!lecture || !course) {
      return res.status(404).json({ message: "Lecture not found" });
    }
    if (String(course.id) !== String(req.params.courseId)) {
      return res.status(400).json({ message: "courseId mismatch" });
    }
    if (lecture.objectKey !== objectKey) {
      return res.status(400).json({ message: "objectKey mismatch" });
    }
    if (!objectKey.startsWith(`lectures/${lectureId}/`)) {
      return res.status(400).json({ message: "Invalid object key" });
    }

    const exists = await headObjectExists(objectKey);
    if (!exists) {
      await lecture.update({
        mediaStatus: "failed",
        processingError: "Master object missing in R2 after local ingest",
      });
      return res.status(400).json({
        message: "Master object not found in R2 — upload before finish",
      });
    }

    if (mode === "ready") {
      const readyPatch = {
        objectKey,
        hlsManifestKey,
        qualityMetadata: qualityMetadata || null,
        mediaStatus: "ready",
        storageProvider: "s3",
        processingError: null,
      };
      const parsedDuration = Number(duration);
      if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
        readyPatch.duration = parsedDuration;
      }
      await lecture.update(readyPatch);

      if (readyPatch.duration && lecture.SectionId) {
        await updateSectionDuration(lecture.SectionId);
        await updateCourseDuration(course.id);
      }

      const folder = await ensureStudioCourseFolder();
      await syncCourseDirectory(course.directory, folder.id);
      await lecture.reload();

      return res.status(200).json({
        message: "Ingest complete — lecture ready for playback",
        lectureId: lecture.id,
        mediaStatus: lecture.mediaStatus,
        hlsManifestKey: lecture.hlsManifestKey,
      });
    }

    await markLecturePendingById(lectureId, objectKey);

    const folder = await ensureStudioCourseFolder();
    await syncCourseDirectory(course.directory, folder.id);
    await lecture.reload();

    res.status(200).json({
      message: "Ingest complete — queued for media worker encoding",
      lectureId: lecture.id,
      mediaStatus: lecture.mediaStatus,
      processing:
        "Master is in R2. Encoding for streaming will run on the media worker.",
    });
  } catch (error) {
    console.error("[studio-bulk-ingest] finish:", error);
    res.status(500).json({ message: "Could not finish bulk ingest" });
  }
};
