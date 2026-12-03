import fs from "fs";
import { Op } from "sequelize";
import { Lecture, Section, Course } from "../models/index.js";
import { isCourseOwner } from "../services/entitlement.js";
import { isObjectStorageEnabled } from "../config/features.js";

const assertStaffOnCourse = (user, course) => {
  if (user?.role === "admin") return true;
  return isCourseOwner(user, course);
};

const loadLectureForStaff = async (lectureId, user) => {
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
  if (!assertStaffOnCourse(user, course)) {
    const error = new Error("Not allowed");
    error.status = 403;
    throw error;
  }
  return { lecture, course };
};

const localMasterReady = (lecturePath) => {
  if (!lecturePath || !fs.existsSync(lecturePath)) return false;
  try {
    const stat = fs.statSync(lecturePath);
    return stat.isFile() && stat.size > 1024;
  } catch {
    return false;
  }
};

const isLegacyDiskLecture = (lecture) =>
  !lecture.hlsManifestKey &&
  localMasterReady(lecture.path) &&
  lecture.mediaStatus !== "uploading";

export const queueLectureCloudMigration = async (lectureId) => {
  if (!isObjectStorageEnabled()) {
    const error = new Error("Cloud storage is not configured");
    error.status = 503;
    throw error;
  }
  const lecture = await Lecture.findByPk(lectureId);
  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }
  if (lecture.hlsManifestKey && lecture.mediaStatus === "ready") {
    const error = new Error("Lecture already uses cloud playback");
    error.status = 400;
    throw error;
  }
  if (!isLegacyDiskLecture(lecture)) {
    const error = new Error(
      "No local master on disk to migrate (or upload still in progress)",
    );
    error.status = 400;
    throw error;
  }

  await lecture.update({
    mediaStatus: "pending",
    storageProvider: "s3",
    processingError: null,
  });
  return lecture;
};

export const migrateStudioLecture = async (req, res) => {
  try {
    const { lecture } = await loadLectureForStaff(
      req.params.lectureId,
      req.user,
    );
    if (!isLegacyDiskLecture(lecture)) {
      return res.status(400).json({
        message: lecture.hlsManifestKey
          ? "Already on cloud HLS"
          : "Nothing to migrate from disk",
      });
    }
    const updated = await queueLectureCloudMigration(lecture.id);
    res.json({
      message: "Queued for cloud migration (upload + HLS encode)",
      lectureId: updated.id,
      mediaStatus: updated.mediaStatus,
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[studio-migrate]", error);
    res.status(status).json({ message: error.message || "Migration failed" });
  }
};

export const migrateStudioCourseLegacy = async (req, res) => {
  try {
    if (!isObjectStorageEnabled()) {
      return res
        .status(503)
        .json({ message: "Cloud storage is not configured" });
    }

    const course = await Course.findByPk(req.params.courseId, {
      include: [
        {
          model: Section,
          as: "sections",
          include: [{ model: Lecture, as: "lectures" }],
        },
      ],
    });
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }
    if (!assertStaffOnCourse(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const limit = Math.min(
      50,
      Math.max(1, Number(req.body?.limit || req.query?.limit || 10)),
    );

    const legacy = await Lecture.findAll({
      where: {
        [Op.or]: [{ hlsManifestKey: null }, { hlsManifestKey: "" }],
        mediaStatus: { [Op.notIn]: ["uploading", "pending", "processing"] },
      },
      include: [
        {
          model: Section,
          as: "section",
          required: true,
          where: { CourseId: course.id },
        },
      ],
      limit: limit * 3,
    });

    let queued = 0;
    for (const lecture of legacy) {
      if (queued >= limit) break;
      if (!isLegacyDiskLecture(lecture)) continue;
      await queueLectureCloudMigration(lecture.id);
      queued += 1;
    }

    res.json({
      message:
        queued > 0
          ? `Queued ${queued} lecture(s) for cloud migration`
          : "No local-only lectures found in this course",
      queued,
    });
  } catch (error) {
    console.error("[studio-migrate-course]", error);
    res.status(500).json({ message: "Migration batch failed" });
  }
};