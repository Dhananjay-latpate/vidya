import { Lecture, Section, Course } from "../models/index.js";
import { isCourseOwner } from "../services/entitlement.js";

const ALLOWED_PUBLISH = new Set(["draft", "published", "archived"]);
const ALLOWED_MEDIA_RETRY = new Set(["failed", "pending", "missing"]);

export const getStudioLectureStatus = async (req, res) => {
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
    const course = lecture.section?.course;
    const allowed =
      req.user.role === "admin" || isCourseOwner(req.user, course);
    if (!allowed) {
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
    console.error(error);
    res.status(500).json({ message: "Failed to load status" });
  }
};

export const patchStudioLecture = async (req, res) => {
  const { lectureId } = req.params;

  try {
    const lecture = await Lecture.findByPk(lectureId, {
      include: [
        {
          model: Section,
          as: "section",
          include: [{ model: Course, as: "course" }],
        },
      ],
    });

    if (!lecture?.section?.course) {
      return res.status(404).json({ message: "Lecture not found" });
    }

    const course = lecture.section.course;
    const allowed =
      req.user.role === "admin" || isCourseOwner(req.user, course);
    if (!allowed) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const updates = {};
    if (req.body?.publishStatus != null) {
      if (!ALLOWED_PUBLISH.has(req.body.publishStatus)) {
        return res.status(400).json({ message: "Invalid publishStatus" });
      }
      updates.publishStatus = req.body.publishStatus;
    }
    if (req.body?.scheduledAt !== undefined) {
      updates.scheduledAt = req.body.scheduledAt
        ? new Date(req.body.scheduledAt)
        : null;
    }
    if (req.body?.mediaStatus === "pending") {
      if (!ALLOWED_MEDIA_RETRY.has(lecture.mediaStatus)) {
        return res
          .status(400)
          .json({ message: "Lecture is not eligible for reprocessing" });
      }
      updates.mediaStatus = "pending";
      updates.processingError = null;
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({ message: "No valid fields to update" });
    }

    await lecture.update(updates);
    res.json(lecture);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to update lecture" });
  }
};