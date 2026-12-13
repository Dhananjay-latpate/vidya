import path from "path";
import fs, { promises as fsp } from "fs";
import {
  Course,
  CourseFolder,
  Lecture,
  Section,
} from "../models/index.js";
import { MEDIA_LIBRARY_PATH } from "../config/path.js";
import { normalizePath, syncCourseDirectory } from "../controllers/courseController.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { isCourseOwner } from "./entitlement.js";
import {
  createMultipartUpload,
  getPresignedUploadPartUrl,
  completeMultipartUpload,
  abortMultipartUpload,
} from "../utils/objectStorage.js";
import { markLecturePendingById } from "./mediaPipeline.js";
import {
  updateSectionDuration,
  updateCourseDuration,
} from "../controllers/courseController.js";
import { MIN_MEDIA_PROBE_BYTES } from "../utils/transcode.js";

const CANCELLABLE_MEDIA = new Set([
  "uploading",
  "pending",
  "processing",
  "failed",
]);

const pad2 = (n) => String(n).padStart(2, "0");
const DEFAULT_PART_BYTES = 8 * 1024 * 1024;

const sanitizeLabel = (name) =>
  String(name || "Untitled")
    .replace(/[/\\<>:"|?*]/g, "")
    .trim()
    .slice(0, 120) || "Untitled";

const nextLectureNumber = async (sectionPath) => {
  const entries = await fsp.readdir(sectionPath, { withFileTypes: true });
  let max = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const match = entry.name.match(/^(\d+)/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return max + 1;
};

const ensureStudioCourseFolder = async () => {
  const directory = normalizePath(MEDIA_LIBRARY_PATH);
  await fsp.mkdir(directory, { recursive: true });
  let folder = await CourseFolder.findOne({ where: { directory } });
  if (!folder) {
    const stats = await fsp.stat(directory);
    folder = await CourseFolder.create({
      directory,
      lastModified: stats.mtime,
      lastChecked: new Date(),
    });
  }
  return folder;
};

const assertCourseStaff = (user, course) => {
  if (user?.role === "admin") return true;
  return isCourseOwner(user, course);
};

/**
 * @param {object} options
 * @param {boolean} [options.skipStaffCheck] — PIN upload gate already authorized the course
 * @param {string|null} [options.forcedSectionId] — prefer link default section when body omits one
 */
export const resolveUploadTarget = async (
  courseId,
  body,
  user,
  options = {},
) => {
  const course = await Course.findByPk(courseId);
  if (!course?.directory || !fs.existsSync(course.directory)) {
    const error = new Error("Course not found");
    error.status = 404;
    throw error;
  }
  if (!options.skipStaffCheck && !assertCourseStaff(user, course)) {
    const error = new Error("Not allowed");
    error.status = 403;
    throw error;
  }

  const sectionId = body?.sectionId || options.forcedSectionId || null;
  let section = sectionId
    ? await Section.findOne({ where: { id: sectionId, CourseId: course.id } })
    : await Section.findOne({
        where: { CourseId: course.id },
        order: [["order", "ASC"]],
      });

  if (!section) {
    const error = new Error(
      "Add at least one section before uploading lectures",
    );
    error.status = 400;
    throw error;
  }

  const sectionPath = path.join(course.directory, section.originalName);
  await fsp.mkdir(sectionPath, { recursive: true });

  const lectureTitle = sanitizeLabel(body?.title || "Lecture");
  const lectureNum = await nextLectureNumber(sectionPath);
  const originalName = String(body?.originalFilename || "").toLowerCase();
  const extMatch = originalName.match(/\.(mp4|mkv|avi|mov|webm)$/);
  const safeExt = extMatch ? `.${extMatch[1]}` : ".mp4";
  const filename = `${pad2(lectureNum)} ${lectureTitle}${safeExt}`;
  const savedPath = path.join(sectionPath, filename);

  return { course, section, savedPath, filename, safeExt, lectureTitle };
};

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

    const target = await resolveUploadTarget(
      req.params.courseId,
      req.body,
      req.user,
    );

    await fsp.writeFile(target.savedPath, Buffer.alloc(0));

    const folder = await ensureStudioCourseFolder();
    await syncCourseDirectory(target.course.directory, folder.id);

    const lecture = await Lecture.findOne({ where: { path: target.savedPath } });
    if (!lecture) {
      return res
        .status(500)
        .json({ message: "Could not register lecture in catalog" });
    }

    const objectKey = masterObjectKey(lecture.id, target.safeExt);
    const contentType =
      req.body?.contentType || "video/mp4";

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

    await lecture.update({
      mediaStatus: "uploading",
      storageProvider: "s3",
      objectKey,
      processingError: null,
      duration: 0,
    });

    res.status(201).json({
      mode: "r2-multipart",
      lectureId: lecture.id,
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

const lectureBelongsToCourse = (lecture, courseId) =>
  lecture?.section?.course?.id === courseId;

/**
 * Resolve section for PIN-gate without requiring the lecture volume on disk.
 * Catalog rows are created in Postgres; video bytes go straight to R2.
 */
const resolveGateSection = async (courseId, body, forcedSectionId) => {
  const course = await Course.findByPk(courseId);
  if (!course) {
    const error = new Error("Course not found");
    error.status = 404;
    throw error;
  }

  const sectionId = body?.sectionId || forcedSectionId || null;
  let section = sectionId
    ? await Section.findOne({ where: { id: sectionId, CourseId: course.id } })
    : await Section.findOne({
        where: { CourseId: course.id },
        order: [["order", "ASC"]],
      });

  if (!section) {
    const error = new Error(
      "Add at least one section before uploading lectures",
    );
    error.status = 400;
    throw error;
  }

  const lectureTitle = sanitizeLabel(body?.title || "Lecture");
  const originalName = String(body?.originalFilename || "").toLowerCase();
  const extMatch = originalName.match(/\.(mp4|mkv|avi|mov|webm)$/);
  const safeExt = extMatch ? `.${extMatch[1]}` : ".mp4";

  const existing = await Lecture.findAll({
    where: { SectionId: section.id },
    attributes: ["order", "originalName"],
  });
  let maxOrder = 0;
  for (const row of existing) {
    const fromOrder = Number(row.order) || 0;
    const fromName = parseInt(String(row.originalName || "").match(/^(\d+)/)?.[1] || "0", 10);
    maxOrder = Math.max(maxOrder, fromOrder, fromName);
  }
  const lectureNum = maxOrder + 1;
  const filename = `${pad2(lectureNum)} ${lectureTitle}${safeExt}`;

  return { course, section, lectureTitle, safeExt, lectureNum, filename };
};

/**
 * PIN-gate init — multipart upload goes directly to R2 (no VIDYA app hop for bytes).
 */
export const initGateDirectUpload = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res.status(503).json({
        message:
          "Cloud storage is not configured. Ask an admin to set STORAGE_* / R2_* variables.",
      });
    }

    const fileSize = Number(req.body?.fileSize || 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      return res.status(400).json({ message: "fileSize is required" });
    }

    const partSize = Number(
      process.env.STORAGE_UPLOAD_PART_BYTES || DEFAULT_PART_BYTES,
    );
    const partCount = Math.max(1, Math.ceil(fileSize / partSize));
    const link = req.uploadLink;

    const target = await resolveGateSection(
      link.courseId,
      req.body,
      link.sectionId,
    );

    // Create catalog row first so the R2 object key is lectures/{id}/master.ext
    const lecture = await Lecture.create({
      originalName: target.filename,
      cleanedName: target.lectureTitle,
      order: target.lectureNum,
      type: "video",
      path: `r2-pending/${target.filename}`,
      duration: 0,
      SectionId: target.section.id,
      mediaStatus: "uploading",
      storageProvider: "s3",
      publishStatus: "published",
    });

    const objectKey = masterObjectKey(lecture.id, target.safeExt);
    // Stable path for workers / cancel — not a local volume file.
    await lecture.update({
      path: `r2://${objectKey}`,
      objectKey,
      processingError: null,
    });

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

    res.status(201).json({
      mode: "r2-multipart",
      lectureId: lecture.id,
      objectKey,
      uploadId,
      partSize,
      partCount,
      parts,
      message: "Upload parts directly to Cloudflare R2.",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[upload-gate] init:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not start cloud upload" });
  }
};

export const completeGateDirectUpload = async (req, res) => {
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
    if (!lectureBelongsToCourse(lecture, req.uploadLink.courseId)) {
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
      console.error("[upload-gate] complete multipart:", error);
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
    await lecture.reload();

    if (lecture.SectionId) {
      try {
        await updateSectionDuration(lecture.SectionId);
      } catch {
        /* duration may stay 0 until worker probes */
      }
    }
    try {
      await updateCourseDuration(course.id);
    } catch {
      /* ignore */
    }

    try {
      await req.uploadLink.increment("uploadCount");
      await req.uploadLink.reload();
    } catch (error) {
      console.warn("[upload-gate] uploadCount:", error.message);
    }

    res.status(200).json({
      message: "Upload complete",
      lectureId: lecture.id,
      mediaStatus: lecture.mediaStatus,
      uploadCount: req.uploadLink.uploadCount,
      processing:
        "Saved to R2. Encoding for mobile streaming has started.",
    });
  } catch (error) {
    console.error("[upload-gate] complete:", error);
    res.status(500).json({ message: "Could not complete upload" });
  }
};

export const cancelGateDirectUpload = async (req, res) => {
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
    if (!lectureBelongsToCourse(lecture, req.uploadLink.courseId)) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const status = lecture.mediaStatus || "uploading";
    if (!CANCELLABLE_MEDIA.has(status)) {
      return res.status(400).json({
        message: "This lecture cannot be cancelled (already published).",
      });
    }

    const key = objectKey || lecture.objectKey;
    if (uploadId && key && key.startsWith(`lectures/${lectureId}/`)) {
      try {
        await abortMultipartUpload(key, uploadId);
      } catch (error) {
        console.warn("[upload-gate] abort multipart:", error.message);
      }
    }

    const sectionId = lecture.SectionId;
    const courseId = course.id;
    await lecture.destroy();

    if (sectionId) {
      try {
        await updateSectionDuration(sectionId);
      } catch {
        /* ignore */
      }
    }
    if (courseId) {
      try {
        await updateCourseDuration(courseId);
      } catch {
        /* ignore */
      }
    }

    res.json({ ok: true, message: "Upload cancelled" });
  } catch (error) {
    console.error("[upload-gate] cancel:", error);
    res.status(500).json({ message: "Could not cancel upload" });
  }
};

export const getGateLectureStatus = async (req, res) => {
  try {
    const lecture = await Lecture.findByPk(req.params.lectureId, {
      attributes: [
        "id",
        "cleanedName",
        "mediaStatus",
        "publishStatus",
        "processingError",
        "hlsManifestKey",
      ],
      include: [
        {
          model: Section,
          as: "section",
          attributes: ["CourseId"],
          include: [{ model: Course, as: "course", attributes: ["id"] }],
        },
      ],
    });
    if (!lecture) {
      return res.status(404).json({ message: "Lecture not found" });
    }
    if (lecture.section?.course?.id !== req.uploadLink.courseId) {
      return res.status(403).json({ message: "Not allowed" });
    }
    res.json({
      id: lecture.id,
      cleanedName: lecture.cleanedName,
      mediaStatus: lecture.mediaStatus,
      publishStatus: lecture.publishStatus,
      processingError: lecture.processingError,
      readyForCdn: Boolean(lecture.hlsManifestKey),
    });
  } catch (error) {
    console.error("[upload-gate] status:", error);
    res.status(500).json({ message: "Failed to load status" });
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