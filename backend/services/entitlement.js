import { Op } from "sequelize";
import { isEnrollmentEnforced } from "../config/features.js";
import {
  Course,
  Enrollment,
  Lecture,
  Section,
} from "../models/index.js";

const VISIBILITY = {
  OPEN: "open",
  ENROLLED_ONLY: "enrolled_only",
  HIDDEN: "hidden",
};

export const isStaffUser = (user) =>
  user?.role === "admin" || user?.role === "teacher";

export const isCourseOwner = (user, course) =>
  Boolean(user && course?.ownerUserId && course.ownerUserId === user.id);

export const isLecturePublishedForStudents = (lecture, now = new Date()) => {
  if (!lecture) return false;
  if (lecture.publishStatus && lecture.publishStatus !== "published") {
    return false;
  }
  if (lecture.scheduledAt && new Date(lecture.scheduledAt) > now) {
    return false;
  }
  const mediaStatus = lecture.mediaStatus || "ready";
  // live / processing: students may open the lecture (live play or "Saving…").
  const playableMedia = new Set(["ready", "missing", "live", "processing"]);
  if (!playableMedia.has(mediaStatus)) {
    return false;
  }
  if (mediaStatus === "missing" && !lecture.path) {
    return false;
  }
  return true;
};

export const canViewCourseSync = (user, course, enrolledCourseIds, ownedCourseIds) => {
  if (!course) return false;
  if (user?.role === "admin") return true;
  if (course.visibility === VISIBILITY.HIDDEN) return false;
  if (isCourseOwner(user, course)) return true;
  if (!isEnrollmentEnforced() || course.visibility === VISIBILITY.OPEN) {
    return true;
  }
  if (course.visibility === VISIBILITY.ENROLLED_ONLY) {
    return enrolledCourseIds.has(course.id) || ownedCourseIds.has(course.id);
  }
  return true;
};

export const loadEntitlementContext = async (user) => {
  if (!user) {
    return {
      enrolledCourseIds: new Set(),
      ownedCourseIds: new Set(),
    };
  }

  if (user.role === "admin") {
    return {
      enrolledCourseIds: new Set(),
      ownedCourseIds: new Set(),
      isAdmin: true,
    };
  }

  const [enrollments, owned] = await Promise.all([
    Enrollment.findAll({
      where: { UserId: user.id, status: "active" },
      attributes: ["CourseId"],
    }),
    Course.findAll({
      where: { ownerUserId: user.id },
      attributes: ["id"],
    }),
  ]);

  return {
    enrolledCourseIds: new Set(enrollments.map((row) => row.CourseId)),
    ownedCourseIds: new Set(owned.map((row) => row.id)),
    isAdmin: false,
  };
};

export const canViewCourse = async (user, course) => {
  const context = await loadEntitlementContext(user);
  if (context.isAdmin) return true;
  return canViewCourseSync(
    user,
    course,
    context.enrolledCourseIds,
    context.ownedCourseIds,
  );
};

export const listVisibleCourseIds = async (user) => {
  const context = await loadEntitlementContext(user);
  if (context.isAdmin) {
    const all = await Course.findAll({ attributes: ["id"] });
    return all.map((course) => course.id);
  }

  const courses = await Course.findAll({
    attributes: ["id", "visibility", "ownerUserId"],
  });

  return courses
    .filter((course) =>
      canViewCourseSync(
        user,
        course,
        context.enrolledCourseIds,
        context.ownedCourseIds,
      ),
    )
    .map((course) => course.id);
};

export const listVisibleCoursesWhere = async (user) => {
  const ids = await listVisibleCourseIds(user);
  if (!ids.length) {
    return { id: { [Op.eq]: null } };
  }
  return { id: { [Op.in]: ids } };
};

export const filterLecturesForUser = (lectures, user, course) => {
  const staffOnCourse =
    user?.role === "admin" || isCourseOwner(user, course);
  if (staffOnCourse) return lectures;
  return lectures.filter((lecture) => isLecturePublishedForStudents(lecture));
};

export const assertCanViewCourse = async (user, courseId) => {
  const course = await Course.findByPk(courseId);
  if (!course) {
    const error = new Error("Course not found");
    error.status = 404;
    throw error;
  }
  if (!(await canViewCourse(user, course))) {
    const error = new Error("You do not have access to this course");
    error.status = 403;
    throw error;
  }
  return course;
};

export const canPlayLecture = async (user, lectureId) => {
  const lecture = await Lecture.findByPk(lectureId, {
    include: [
      {
        model: Section,
        as: "section",
        include: [{ model: Course, as: "course" }],
      },
    ],
  });
  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }

  const course = lecture.section?.course;
  if (!course) {
    const error = new Error("Course not found");
    error.status = 404;
    throw error;
  }

  if (!(await canViewCourse(user, course))) {
    const error = new Error("You do not have access to this lecture");
    error.status = 403;
    throw error;
  }

  const staffOnCourse =
    user?.role === "admin" || isCourseOwner(user, course);
  if (!staffOnCourse && !isLecturePublishedForStudents(lecture)) {
    const error = new Error("This lecture is not available yet");
    error.status = 403;
    throw error;
  }

  return { lecture, course };
};