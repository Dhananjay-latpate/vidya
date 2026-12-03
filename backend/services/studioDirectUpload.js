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
  listMultipartUploadParts,
} from "../utils/objectStorage.js";
import {
  planMultipartUpload,
  DEFAULT_PRESIGN_BATCH,
  DEFAULT_UPLOAD_CONCURRENCY,
} from "../utils/uploadMultipartPlan.js";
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
const MAX_PRESIGN_PARTS = 256;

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

const resolveUploadTarget = async (courseId, body, user) => {
  const course = await Course.findByPk(courseId);
  if (!course?.directory || !fs.existsSync(course.directory)) {
    const error = new Error("Course not found");
    error.status = 404;
    throw error;
  }
  if (!assertCourseStaff(user, course)) {
    const error = new Error("Not allowed");
    error.status = 403;
    throw error;
  }

  const sectionId = body?.sectionId;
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

const loadStaffLecture = async (lectureId, user) => {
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
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }
  if (!assertCourseStaff(user, course)) {
    const error = new Error("Not allowed");
    error.status = 403;
    throw error;
  }
  return { lecture, course };
};

export const initStudioDirectUpload = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res.json({ mode: "railway" });
    }

    const fileSize = Number(req.body?.fileSize || 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      return res.status(400).json({ message: "fileSize is required" });
    }

    let partSize;
    let partCount;
    try {
      ({ partSize, partCount } = planMultipartUpload(
        fileSize,
        Number(process.env.STORAGE_UPLOAD_PART_BYTES || 0) || undefined,
      ));
    } catch (planError) {
      return res.status(400).json({ message: planError.message });
    }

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
      presignBatchSize: Number(
        process.env.STORAGE_UPLOAD_PRESIGN_BATCH || DEFAULT_PRESIGN_BATCH,
      ),
      uploadConcurrency: Number(
        process.env.STORAGE_UPLOAD_CONCURRENCY || DEFAULT_UPLOAD_CONCURRENCY,
      ),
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

export const presignStudioUploadParts = async (req, res) => {
  try {
    const { lectureId, uploadId, objectKey, partNumbers } = req.body || {};
    if (
      !lectureId ||
      !uploadId ||
      !objectKey ||
      !Array.isArray(partNumbers) ||
      !partNumbers.length
    ) {
      return res.status(400).json({ message: "Invalid presign payload" });
    }
    if (partNumbers.length > MAX_PRESIGN_PARTS) {
      return res.status(400).json({
        message: `At most ${MAX_PRESIGN_PARTS} part URLs per request`,
      });
    }

    const { lecture } = await loadStaffLecture(lectureId, req.user);
    if (lecture.objectKey !== objectKey) {
      return res.status(400).json({ message: "objectKey mismatch" });
    }
    if (!objectKey.startsWith(`lectures/${lectureId}/`)) {
      return res.status(400).json({ message: "Invalid object key" });
    }
    if (lecture.mediaStatus !== "uploading") {
      return res
        .status(400)
        .json({ message: "Lecture is not accepting part uploads" });
    }

    const parts = await Promise.all(
      partNumbers.map(async (raw) => {
        const partNumber = Number(raw);
        if (!Number.isInteger(partNumber) || partNumber < 1) {
          throw Object.assign(new Error("Invalid partNumber"), { status: 400 });
        }
        const url = await getPresignedUploadPartUrl(
          objectKey,
          uploadId,
          partNumber,
        );
        return { partNumber, url };
      }),
    );

    res.json({ parts });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[studio-direct-upload] presign:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not presign upload parts" });
  }
};

export const completeStudioDirectUpload = async (req, res) => {
  try {
    const { lectureId, uploadId, objectKey, parts, expectedPartCount } =
      req.body || {};
    if (!lectureId || !uploadId || !objectKey) {
      return res.status(400).json({ message: "Invalid completion payload" });
    }

    const { lecture, course } = await loadStaffLecture(lectureId, req.user);
    if (lecture.objectKey !== objectKey) {
      return res.status(400).json({ message: "objectKey mismatch" });
    }
    if (!objectKey.startsWith(`lectures/${lectureId}/`)) {
      return res.status(400).json({ message: "Invalid object key" });
    }

    let assembledParts = Array.isArray(parts) ? parts : [];
    if (!assembledParts.length) {
      assembledParts = await listMultipartUploadParts(objectKey, uploadId);
    }
    if (!assembledParts.length) {
      return res.status(400).json({
        message: "No uploaded parts found — finish uploading before complete",
      });
    }
    const expected = Number(expectedPartCount);
    if (
      Number.isFinite(expected) &&
      expected > 0 &&
      assembledParts.length !== expected
    ) {
      return res.status(400).json({
        message: `Expected ${expected} parts but R2 has ${assembledParts.length}`,
      });
    }

    try {
      await completeMultipartUpload(objectKey, uploadId, assembledParts);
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