import fs, { promises as fsp } from "fs";
import {
  Course,
  Lecture,
  LiveSession,
  Op,
  Section,
} from "../models/index.js";
import { isLiveLectureEnabled } from "../config/features.js";
import {
  assertCourseStaff,
  registerStudioLectureSlot,
} from "./studioLectureSlot.js";
import { assertCanViewCourse } from "./entitlement.js";
import {
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";
import { isStreamConfigured, createLiveInput } from "./cloudflareStream.js";
import { MIN_MEDIA_PROBE_BYTES } from "../utils/transcode.js";

const ACTIVE_STATUSES = new Set([
  "scheduled",
  "waiting",
  "live",
  "ending",
  "processing_vod",
]);

const requireLiveFeature = () => {
  if (!isLiveLectureEnabled()) {
    const error = new Error("Live lectures are disabled");
    error.status = 404;
    throw error;
  }
};

const loadSessionForStaff = async (sessionId, user) => {
  const session = await LiveSession.findByPk(sessionId, {
    include: [
      { model: Course, as: "course" },
      { model: Section, as: "section" },
      { model: Lecture, as: "lecture" },
    ],
  });
  if (!session) {
    const error = new Error("Live session not found");
    error.status = 404;
    throw error;
  }
  if (!assertCourseStaff(user, session.course)) {
    const error = new Error("Not allowed");
    error.status = 403;
    throw error;
  }
  return session;
};

export const createLiveSession = async (req, res) => {
  try {
    requireLiveFeature();

    const { sectionId, title, scheduledStartAt } = req.body || {};
    if (!title?.trim()) {
      return res.status(400).json({ message: "title is required" });
    }
    if (!sectionId) {
      return res.status(400).json({ message: "sectionId is required" });
    }

    const slot = await registerStudioLectureSlot({
      courseId: req.params.courseId,
      sectionId,
      title: title.trim(),
      originalFilename: "live.mp4",
      user: req.user,
    });

    await slot.lecture.update({
      mediaStatus: "live",
      publishStatus: "published",
      storageProvider: "stream",
      objectKey: null,
      hlsManifestKey: null,
      duration: 0,
      processingError: null,
      qualityMetadata: {
        live: true,
        source: "cloudflare-stream",
      },
    });

    let streamLiveInputId = null;
    let streamConfigured = isStreamConfigured();
    let streamReady = false;

    if (streamConfigured) {
      try {
        const input = await createLiveInput({
          vidyaLectureId: slot.lecture.id,
          courseId: slot.course.id,
          title: slot.lectureTitle,
        });
        streamLiveInputId = input?.uid || null;
        streamReady = Boolean(streamLiveInputId);
      } catch (error) {
        if (error.code !== "STREAM_L1_PENDING" && error.code !== "STREAM_NOT_CONFIGURED") {
          throw error;
        }
        // L0: keep catalog slot; broadcast credentials come in L1.
        streamConfigured = isStreamConfigured();
      }
    }

    const session = await LiveSession.create({
      title: slot.lectureTitle,
      status: scheduledStartAt ? "scheduled" : "waiting",
      scheduledStartAt: scheduledStartAt ? new Date(scheduledStartAt) : null,
      streamLiveInputId,
      playbackProvider: "stream",
      hostUserId: req.user.id,
      CourseId: slot.course.id,
      SectionId: slot.section.id,
      LectureId: slot.lecture.id,
    });

    await slot.lecture.update({
      qualityMetadata: {
        live: true,
        source: "cloudflare-stream",
        liveSessionId: session.id,
        streamConfigured,
        streamReady,
      },
    });

    res.status(201).json({
      liveSessionId: session.id,
      lectureId: slot.lecture.id,
      courseId: slot.course.id,
      sectionId: slot.section.id,
      title: slot.lectureTitle,
      status: session.status,
      mediaStatus: "live",
      streamConfigured,
      streamReady,
      message: streamReady
        ? "Live lecture slot created — open broadcast credentials to go live."
        : streamConfigured
          ? "Live lecture slot created. Stream API wiring lands in phase L1 — credentials not ready yet."
          : "Live lecture slot created in this course/section. Configure Cloudflare Stream env vars, then continue with phase L1.",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] create:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not create live session" });
  }
};

export const getLiveBroadcastCredentials = async (req, res) => {
  try {
    requireLiveFeature();
    const session = await loadSessionForStaff(req.params.id, req.user);

    if (!isStreamConfigured()) {
      return res.status(501).json({
        configured: false,
        liveSessionId: session.id,
        lectureId: session.LectureId,
        message:
          "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_API_TOKEN, then complete phase L1 Stream API wiring.",
      });
    }

    if (!session.streamLiveInputId) {
      return res.status(501).json({
        configured: true,
        streamReady: false,
        liveSessionId: session.id,
        lectureId: session.LectureId,
        message:
          "Stream Live input creation is phase L1 — lecture slot is already registered in the course.",
      });
    }

    return res.status(501).json({
      configured: true,
      streamReady: false,
      liveSessionId: session.id,
      lectureId: session.LectureId,
      streamLiveInputId: session.streamLiveInputId,
      message: "Broadcast credential fetch lands in phase L1.",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] broadcast:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not load broadcast credentials" });
  }
};

export const endLiveSession = async (req, res) => {
  try {
    requireLiveFeature();
    const session = await loadSessionForStaff(req.params.id, req.user);

    if (!ACTIVE_STATUSES.has(session.status) && session.status !== "ready") {
      return res.status(400).json({ message: "Session is already closed" });
    }

    await session.update({ status: "processing_vod" });
    if (session.lecture) {
      await session.lecture.update({
        mediaStatus: "processing",
        processingError: isStreamConfigured()
          ? null
          : "Waiting for Cloudflare Stream (phase L1) to finalize recording",
      });
    }

    res.json({
      ok: true,
      liveSessionId: session.id,
      lectureId: session.LectureId,
      status: "processing_vod",
      mediaStatus: "processing",
      message: "Live session ending — saving lecture into this course slot.",
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] end:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not end live session" });
  }
};

export const cancelLiveSession = async (req, res) => {
  try {
    requireLiveFeature();
    const session = await loadSessionForStaff(req.params.id, req.user);

    if (session.status === "ready") {
      return res.status(400).json({
        message: "Recording is ready — cancel is not available",
      });
    }

    const lecture = session.lecture;
    const sectionId = session.SectionId;
    const courseId = session.CourseId;

    await session.destroy();

    if (lecture) {
      if (lecture.path && fs.existsSync(lecture.path)) {
        try {
          const stats = await fsp.stat(lecture.path);
          if (stats.size < MIN_MEDIA_PROBE_BYTES) {
            await fsp.unlink(lecture.path);
          }
        } catch (error) {
          console.warn("[live-session] unlink placeholder:", error.message);
        }
      }
      await lecture.destroy();
    }

    if (sectionId) await updateSectionDuration(sectionId);
    if (courseId) await updateCourseDuration(courseId);

    res.json({ ok: true, message: "Live session cancelled" });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] cancel:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not cancel live session" });
  }
};

export const listActiveLiveSessionsForCourse = async (req, res) => {
  try {
    requireLiveFeature();
    const courseId = req.params.courseId;
    await assertCanViewCourse(req.user, courseId);
    const sessions = await LiveSession.findAll({
      where: {
        CourseId: courseId,
        status: { [Op.in]: Array.from(ACTIVE_STATUSES) },
      },
      attributes: [
        "id",
        "title",
        "status",
        "LectureId",
        "SectionId",
        "scheduledStartAt",
        "updatedAt",
      ],
      order: [["updatedAt", "DESC"]],
    });
    res.json({ sessions });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] list active:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not list live sessions" });
  }
};
