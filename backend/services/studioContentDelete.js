import fs, { promises as fsp } from "fs";
import {
  Course,
  CourseProgress,
  Lecture,
  LectureProgress,
  LiveSession,
  PathFile,
  Section,
  TagsAndBookmark,
  User,
} from "../models/index.js";
import {
  updateCourseDuration,
  updateSectionDuration,
  collectPathIdsForCourse,
} from "../controllers/courseController.js";
import { assertCourseStaff } from "./studioLectureSlot.js";
import { deleteObjectsByPrefix } from "../utils/objectStorage.js";
import {
  deleteLiveInput,
  deleteStreamVideo,
} from "./cloudflareStream.js";

const lecturePrefix = (lectureId) => `lectures/${lectureId}/`;

export const purgeLectureMedia = async (lecture) => {
  const result = {
    localUnlinked: false,
    r2Deleted: 0,
    streamVideo: null,
    liveInput: null,
  };

  if (lecture?.path && fs.existsSync(lecture.path)) {
    try {
      await fsp.unlink(lecture.path);
      result.localUnlinked = true;
    } catch (error) {
      console.warn("[studio-delete] unlink lecture file:", error.message);
    }
  }

  try {
    const r2 = await deleteObjectsByPrefix(lecturePrefix(lecture.id));
    result.r2Deleted = r2.deleted || 0;
  } catch (error) {
    console.warn("[studio-delete] R2 prefix cleanup:", error.message);
  }

  const streamVideoId =
    lecture.qualityMetadata?.streamVideoId ||
    lecture.qualityMetadata?.archive?.streamVideoId;
  const liveInputId =
    lecture.qualityMetadata?.liveInputId ||
    lecture.qualityMetadata?.streamLiveInputId;

  if (streamVideoId) {
    try {
      result.streamVideo = await deleteStreamVideo(streamVideoId);
    } catch (error) {
      console.warn("[studio-delete] Stream video cleanup:", error.message);
    }
  }
  if (liveInputId) {
    try {
      result.liveInput = await deleteLiveInput(liveInputId);
    } catch (error) {
      console.warn("[studio-delete] Stream live input cleanup:", error.message);
    }
  }

  return result;
};

const clearLectureDependents = async (lectureId) => {
  await CourseProgress.update(
    { LectureId: null },
    { where: { LectureId: lectureId } },
  );
  await LectureProgress.destroy({ where: { LectureId: lectureId } });
  await TagsAndBookmark.destroy({ where: { lectureId } });

  const sessions = await LiveSession.findAll({
    where: { LectureId: lectureId },
  });
  for (const session of sessions) {
    if (session.streamLiveInputId) {
      try {
        await deleteLiveInput(session.streamLiveInputId);
      } catch (error) {
        console.warn("[studio-delete] live session input:", error.message);
      }
    }
    if (session.streamVideoId) {
      try {
        await deleteStreamVideo(session.streamVideoId);
      } catch (error) {
        console.warn("[studio-delete] live session video:", error.message);
      }
    }
    await session.destroy();
  }
};

const collectPathIdsForLecture = (lecture) => {
  const pathIds = new Set();
  if (lecture.pathId) pathIds.add(lecture.pathId);
  if (Array.isArray(lecture.content)) {
    for (const item of lecture.content) {
      if (item?.pathId) pathIds.add(item.pathId);
    }
  }
  if (Array.isArray(lecture.subtitles)) {
    for (const item of lecture.subtitles) {
      if (item?.pathId) pathIds.add(item.pathId);
    }
  }
  return Array.from(pathIds);
};

export const destroyLectureFully = async (lecture) => {
  const sectionId = lecture.SectionId;
  const courseId = lecture.section?.course?.id || lecture.section?.CourseId;
  const pathIds = collectPathIdsForLecture(lecture);

  await purgeLectureMedia(lecture);
  await clearLectureDependents(lecture.id);
  await lecture.destroy();

  if (pathIds.length > 0) {
    await PathFile.destroy({ where: { id: pathIds } });
  }
  if (sectionId) {
    await updateSectionDuration(sectionId);
  }
  if (courseId) {
    await updateCourseDuration(courseId);
  }
};

const loadLectureWithCourse = async (lectureId) =>
  Lecture.findByPk(lectureId, {
    include: [
      {
        model: Section,
        as: "section",
        include: [{ model: Course, as: "course" }],
      },
    ],
  });

export const deleteStudioLecture = async (req, res) => {
  try {
    const lecture = await loadLectureWithCourse(req.params.lectureId);
    const course = lecture?.section?.course;
    if (!lecture || !course) {
      return res.status(404).json({ message: "Lecture not found" });
    }
    if (!assertCourseStaff(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    if (lecture.mediaStatus === "live") {
      return res.status(400).json({
        message: "End or cancel the live session before deleting this lecture",
      });
    }

    await destroyLectureFully(lecture);
    res.json({ ok: true, message: "Lecture deleted" });
  } catch (error) {
    console.error("[studio-delete] lecture:", error);
    res
      .status(error.status || 500)
      .json({ message: error.message || "Could not delete lecture" });
  }
};

export const deleteStudioCourse = async (req, res) => {
  try {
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
    if (!assertCourseStaff(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const liveLecture = (course.sections || [])
      .flatMap((section) => section.lectures || [])
      .find((lecture) => lecture.mediaStatus === "live");
    if (liveLecture) {
      return res.status(400).json({
        message: "End or cancel live sessions before deleting this course",
      });
    }

    const pathIds = await collectPathIdsForCourse(course.id);

    for (const section of course.sections || []) {
      for (const lecture of section.lectures || []) {
        lecture.section = section;
        lecture.section.course = course;
        await destroyLectureFully(lecture);
      }
    }

    const directory = course.directory;
    await course.destroy();

    if (pathIds.length > 0) {
      await PathFile.destroy({ where: { id: pathIds } });
    }

    await User.update(
      { featuredCourse: null },
      { where: { featuredCourse: course.id } },
    );

    if (directory && fs.existsSync(directory)) {
      try {
        await fsp.rm(directory, { recursive: true, force: true });
      } catch (error) {
        console.warn("[studio-delete] course directory:", error.message);
      }
    }

    res.json({ ok: true, message: "Course deleted" });
  } catch (error) {
    console.error("[studio-delete] course:", error);
    res
      .status(error.status || 500)
      .json({ message: error.message || "Could not delete course" });
  }
};
