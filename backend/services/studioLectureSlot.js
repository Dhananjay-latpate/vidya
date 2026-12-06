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
import { isCourseOwner } from "./entitlement.js";

const pad2 = (n) => String(n).padStart(2, "0");

export const sanitizeLectureLabel = (name) =>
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

export const ensureStudioCourseFolder = async () => {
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

export const assertCourseStaff = (user, course) => {
  if (user?.role === "admin") return true;
  return isCourseOwner(user, course);
};

/**
 * Register an empty lecture file under a course section — same placement as
 * Teaching uploads. Used by direct upload and live Go-live.
 */
export const registerStudioLectureSlot = async ({
  courseId,
  sectionId,
  title,
  originalFilename,
  user,
}) => {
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

  let section = sectionId
    ? await Section.findOne({ where: { id: sectionId, CourseId: course.id } })
    : await Section.findOne({
        where: { CourseId: course.id },
        order: [["order", "ASC"]],
      });

  if (!section) {
    const error = new Error(
      "Add at least one section before adding lectures",
    );
    error.status = 400;
    throw error;
  }

  const sectionPath = path.join(course.directory, section.originalName);
  await fsp.mkdir(sectionPath, { recursive: true });

  const lectureTitle = sanitizeLectureLabel(title || "Lecture");
  const lectureNum = await nextLectureNumber(sectionPath);
  const originalName = String(originalFilename || "").toLowerCase();
  const extMatch = originalName.match(/\.(mp4|mkv|avi|mov|webm)$/);
  const safeExt = extMatch ? `.${extMatch[1]}` : ".mp4";
  const filename = `${pad2(lectureNum)} ${lectureTitle}${safeExt}`;
  const savedPath = path.join(sectionPath, filename);

  await fsp.writeFile(savedPath, Buffer.alloc(0));

  const folder = await ensureStudioCourseFolder();
  await syncCourseDirectory(course.directory, folder.id);

  const lecture = await Lecture.findOne({ where: { path: savedPath } });
  if (!lecture) {
    const error = new Error("Could not register lecture in catalog");
    error.status = 500;
    throw error;
  }

  return {
    course,
    section,
    lecture,
    filename,
    safeExt,
    lectureTitle,
    savedPath,
  };
};
