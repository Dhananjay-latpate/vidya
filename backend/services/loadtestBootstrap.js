import { Op } from "sequelize";
import {
  Course,
  Enrollment,
  Lecture,
  Section,
  User,
} from "../models/index.js";

const LOADTEST_USERNAME = "loadtest-student";

const lectureInclude = [
  {
    model: Section,
    as: "section",
    attributes: ["id", "CourseId", "cleanedName"],
    include: [
      {
        model: Course,
        as: "course",
        attributes: ["id", "cleanedName", "visibility"],
      },
    ],
  },
];

export const bootstrapLoadtestFixtures = async ({ password } = {}) => {
  let lectures = await Lecture.findAll({
    where: {
      mediaStatus: "ready",
      hlsManifestKey: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] },
    },
    include: lectureInclude,
    order: [["updatedAt", "DESC"]],
    limit: 5,
  });

  let cloudHls = true;
  let queuedForHls = [];
  if (!lectures.length) {
    cloudHls = false;
    lectures = await Lecture.findAll({
      where: { mediaStatus: "ready" },
      include: lectureInclude,
      order: [["updatedAt", "DESC"]],
      limit: 5,
    });

    // Best-effort: if masters already sit on R2, ask the media-worker to pack HLS.
    for (const lecture of lectures) {
      if (lecture.objectKey && !lecture.hlsManifestKey) {
        await lecture.update({
          mediaStatus: "pending",
          processingError: null,
          mediaClaimToken: null,
          mediaClaimedAt: null,
        });
        queuedForHls.push(lecture.id);
      }
    }

    if (queuedForHls.length) {
      lectures = await Lecture.findAll({
        where: { id: { [Op.in]: queuedForHls } },
        include: lectureInclude,
      });
    }
  }

  if (!lectures.length) {
    const error = new Error(
      "No ready lectures found for load-test (upload/encode at least one first)",
    );
    error.status = 404;
    throw error;
  }

  const plainPassword =
    password ||
    process.env.LOADTEST_STUDENT_PASSWORD ||
    `Lt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  let user = await User.findOne({ where: { username: LOADTEST_USERNAME } });
  if (!user) {
    user = await User.create({
      username: LOADTEST_USERNAME,
      password: plainPassword,
      role: "user",
    });
  } else {
    await user.update({ password: plainPassword, role: "user" });
  }

  const primary = lectures[0];
  const courseId = primary.section?.CourseId || primary.section?.course?.id;
  if (courseId) {
    const [enrollment] = await Enrollment.findOrCreate({
      where: { UserId: user.id, CourseId: courseId },
      defaults: { status: "active" },
    });
    if (enrollment.status !== "active") {
      await enrollment.update({ status: "active" });
    }
  }

  return {
    username: LOADTEST_USERNAME,
    password: plainPassword,
    userId: user.id,
    primaryLectureId: primary.id,
    primaryCourseId: courseId || null,
    cloudHls,
    queuedForHls,
    preferredGrantModeHint: cloudHls
      ? "hls-cdn"
      : queuedForHls.length
        ? "encoding"
        : "legacy-or-stream",
    lectures: lectures.map((lecture) => ({
      id: lecture.id,
      name: lecture.cleanedName,
      courseId: lecture.section?.CourseId || lecture.section?.course?.id || null,
      courseName: lecture.section?.course?.cleanedName || null,
      hlsManifestKey: lecture.hlsManifestKey || null,
      objectKey: lecture.objectKey || null,
      storageProvider: lecture.storageProvider || null,
      mediaStatus: lecture.mediaStatus,
      visibility: lecture.section?.course?.visibility || null,
    })),
  };
};
