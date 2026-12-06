import fs, { promises as fsp } from "fs";
import {
  Course,
  Lecture,
  Section,
} from "../models/index.js";
import { isObjectStorageEnabled } from "../config/features.js";
import {
  createMultipartUpload,
  getPresignedUploadPartUrl,
  completeMultipartUpload,
  abortMultipartUpload,
} from "../utils/objectStorage.js";
import { markLecturePendingById } from "./mediaPipeline.js";
import {
  syncCourseDirectory,
  updateSectionDuration,
  updateCourseDuration,
} from "../controllers/courseController.js";
import { MIN_MEDIA_PROBE_BYTES } from "../utils/transcode.js";
import {
  assertCourseStaff,
  ensureStudioCourseFolder,
  registerStudioLectureSlot,
} from "./studioLectureSlot.js";

const CANCELLABLE_MEDIA = new Set([
  "uploading",
  "pending",
  "processing",
  "failed",
]);

const DEFAULT_PART_BYTES = 8 * 1024 * 1024;

const masterObjectKey = (lectureId, ext) =>
  `lectures/${lectureId}/master${ext || ".mp4"}`;

export const initStudioDirectUpload = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res.json({ mode: "railway" });
    }

    const fileSize = Number(req.body?.fileSize || 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      return res.status(400).json({ message: "fileSize is required" });
    }

    const partSize = Number(
      process.env.STORAGE_UPLOAD_PART_BYTES || DEFAULT_PART_BYTES,
    );
    const partCount = Math.max(1, Math.ceil(fileSize / partSize));

    const slot = await registerStudioLectureSlot({
      courseId: req.params.courseId,
      sectionId: req.body?.sectionId,
      title: req.body?.title || "Lecture",
      originalFilename: req.body?.originalFilename,
      user: req.user,
    });

    const objectKey = masterObjectKey(slot.lecture.id, slot.safeExt);
    const contentType = req.body?.contentType || "video/mp4";

    const uploadId = await createMultipartUpload(objectKey, contentType);

    const parts = await Promise.all(
      Array.from({ length: partCount }, async (_, index) => {
        const partNumber = index + 1;
        const url = await getPresignedUploadPartUrl(
          objectKey,
          uploadId,
          partNumber,
        );
        return { partNumber, url };
      }),
    );

    await slot.lecture.update({
      mediaStatus: "uploading",
      storageProvider: "s3",
      objectKey,
      processingError: null,
      duration: 0,
    });

    res.status(201).json({
      mode: "r2-multipart",
      lectureId: slot.lecture.id,
      objectKey,
      uploadId,
      partSize,
      partCount,
      parts,
      message:
        "Upload parts directly to cloud storage — you can leave Teaching after upload starts.",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[studio-direct-upload] init:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not start cloud upload" });
  }
};

export const completeStudioDirectUpload = async (req, res) => {
  try {
    const { lectureId, uploadId, objectKey, parts } = req.body || {};
    if (!lectureId || !uploadId || !objectKey || !Array.isArray(parts)) {
      return res.status(400).json({ message: "Invalid completion payload" });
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
    if (!assertCourseStaff(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    if (lecture.objectKey !== objectKey) {
      return res.status(400).json({ message: "objectKey mismatch" });
    }
    if (!objectKey.startsWith(`lectures/${lectureId}/`)) {
      return res.status(400).json({ message: "Invalid object key" });
    }

    try {
      await completeMultipartUpload(objectKey, uploadId, parts);
    } catch (error) {
      console.error("[studio-direct-upload] complete multipart:", error);
      try {
        await abortMultipartUpload(objectKey, uploadId);
      } catch {
        /* ignore */
      }
      await lecture.update({
        mediaStatus: "failed",
        processingError: "Cloud upload could not be finalized",
      });
      return res.status(500).json({
        message: "Upload finalize failed — try again",
      });
    }

    await markLecturePendingById(lectureId, objectKey);

    const folder = await ensureStudioCourseFolder();
    await syncCourseDirectory(course.directory, folder.id);
    await lecture.reload();

    res.status(200).json({
      message: "Upload complete",
      lectureId: lecture.id,
      mediaStatus: lecture.mediaStatus,
      processing:
        "Upload saved to cloud. Encoding for mobile streaming has started — see Upload progress.",
    });
  } catch (error) {
    console.error("[studio-direct-upload] complete:", error);
    res.status(500).json({ message: "Could not complete upload" });
  }
};

export const cancelStudioDirectUpload = async (req, res) => {
  try {
    const { lectureId } = req.params;
    const { uploadId, objectKey } = req.body || {};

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
    if (!assertCourseStaff(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const status = lecture.mediaStatus || "uploading";
    if (!CANCELLABLE_MEDIA.has(status)) {
      return res.status(400).json({
        message: "This lecture cannot be cancelled (already published to students).",
      });
    }

    const key = objectKey || lecture.objectKey;
    if (uploadId && key && key.startsWith(`lectures/${lectureId}/`)) {
      try {
        await abortMultipartUpload(key, uploadId);
      } catch (error) {
        console.warn("[studio-direct-upload] abort multipart:", error.message);
      }
    }

    if (lecture.path && fs.existsSync(lecture.path)) {
      try {
        const stats = await fsp.stat(lecture.path);
        if (stats.size < MIN_MEDIA_PROBE_BYTES) {
          await fsp.unlink(lecture.path);
        }
      } catch (error) {
        console.warn("[studio-direct-upload] unlink placeholder:", error.message);
      }
    }

    const sectionId = lecture.SectionId;
    const courseId = course.id;
    await lecture.destroy();

    if (sectionId) {
      await updateSectionDuration(sectionId);
    }
    if (courseId) {
      await updateCourseDuration(courseId);
    }

    res.json({ ok: true, message: "Upload cancelled" });
  } catch (error) {
    console.error("[studio-direct-upload] cancel:", error);
    res.status(500).json({ message: "Could not cancel upload" });
  }
};
