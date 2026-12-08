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
import {
  createLiveInput,
  disableLiveInput,
  getLiveInput,
  hasLocalSigningKey,
  isStreamConfigured,
  isStreamDevMock,
} from "./cloudflareStream.js";
import {
  clearDisconnectGrace,
  finalizeLiveSessionRecording,
  markLiveSessionConnected,
  markLiveSessionDisconnected,
} from "./liveSessionFinalize.js";
import { MIN_MEDIA_PROBE_BYTES } from "../utils/transcode.js";

const ACTIVE_STATUSES = new Set([
  "scheduled",
  "waiting",
  "live",
  "ending",
  "processing_vod",
]);

const maxConcurrentLivePerCourse = () => {
  const raw = Number(process.env.STREAM_MAX_CONCURRENT_PER_COURSE || 8);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8;
};

const requireLiveFeature = () => {
  if (!isLiveLectureEnabled()) {
    const error = new Error("Live lectures are disabled");
    error.status = 404;
    throw error;
  }
};

const assertWebhookAuthorized = (req) => {
  const secret = process.env.STREAM_WEBHOOK_SECRET;
  const production =
    String(process.env.NODE_ENV || "").toLowerCase() === "production" &&
    !isStreamDevMock();
  if (!secret) {
    if (production) {
      const error = new Error(
        "STREAM_WEBHOOK_SECRET is required in production",
      );
      error.status = 503;
      throw error;
    }
    return;
  }
  const provided =
    req.get("x-vidya-webhook-secret") ||
    req.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (provided !== secret) {
    const error = new Error("Invalid webhook secret");
    error.status = 401;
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

const credentialsFromInput = (input) => ({
  rtmpsUrl: input?.rtmps?.url || null,
  rtmpsStreamKey: input?.rtmps?.streamKey || null,
  srtUrl: input?.srt?.url || null,
  srtStreamId: input?.srt?.streamId || null,
  srtPassphrase: input?.srt?.passphrase || null,
  streamLiveInputId: input?.uid || null,
});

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

    if (!isStreamConfigured()) {
      return res.status(501).json({
        configured: false,
        message:
          "Cloudflare Stream is not configured. Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_STREAM_API_TOKEN (production) or STREAM_DEV_MOCK=true (local).",
      });
    }

    if (
      String(process.env.NODE_ENV || "").toLowerCase() === "production" &&
      !isStreamDevMock() &&
      !hasLocalSigningKey()
    ) {
      console.warn(
        "[live-session] STREAM_SIGNING_KEY_ID/PEM unset — falling back to per-viewer Stream /token API (limits scale)",
      );
    }

    const activeCount = await LiveSession.count({
      where: {
        CourseId: req.params.courseId,
        status: { [Op.in]: Array.from(ACTIVE_STATUSES) },
      },
    });
    const maxActive = maxConcurrentLivePerCourse();
    if (activeCount >= maxActive) {
      return res.status(429).json({
        message: `This course already has ${activeCount} active live sessions (limit ${maxActive}). End or cancel one first.`,
      });
    }

    const slot = await registerStudioLectureSlot({
      courseId: req.params.courseId,
      sectionId,
      title: title.trim(),
      originalFilename: "live.mp4",
      user: req.user,
    });

    let input;
    try {
      input = await createLiveInput({
        vidyaLectureId: slot.lecture.id,
        courseId: slot.course.id,
        title: slot.lectureTitle,
      });
    } catch (error) {
      // Roll back empty catalog slot if Stream create fails.
      try {
        if (slot.lecture.path && fs.existsSync(slot.lecture.path)) {
          await fsp.unlink(slot.lecture.path);
        }
        await slot.lecture.destroy();
      } catch (cleanupError) {
        console.warn("[live-session] cleanup after stream create:", cleanupError);
      }
      throw error;
    }

    const session = await LiveSession.create({
      title: slot.lectureTitle,
      status: scheduledStartAt ? "scheduled" : "waiting",
      scheduledStartAt: scheduledStartAt ? new Date(scheduledStartAt) : null,
      streamLiveInputId: input.uid,
      playbackProvider: "stream",
      hostUserId: req.user.id,
      CourseId: slot.course.id,
      SectionId: slot.section.id,
      LectureId: slot.lecture.id,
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
        source: isStreamDevMock() ? "stream-dev-mock" : "cloudflare-stream",
        liveSessionId: session.id,
        streamLiveInputId: input.uid,
        streamConfigured: true,
        streamReady: true,
      },
    });

    const credentials = credentialsFromInput(input);

    res.status(201).json({
      liveSessionId: session.id,
      lectureId: slot.lecture.id,
      courseId: slot.course.id,
      sectionId: slot.section.id,
      title: slot.lectureTitle,
      status: session.status,
      mediaStatus: "live",
      streamConfigured: true,
      streamReady: true,
      mock: isStreamDevMock(),
      ...credentials,
      message: isStreamDevMock()
        ? "DEV MOCK live slot created in this course. Use End / save lecture to simulate recording finalize."
        : "Live lecture slot created. Copy RTMPS URL + stream key into OBS and go live.",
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
          "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_API_TOKEN, or STREAM_DEV_MOCK=true for local testing.",
      });
    }

    if (!session.streamLiveInputId) {
      return res.status(409).json({
        configured: true,
        streamReady: false,
        liveSessionId: session.id,
        lectureId: session.LectureId,
        message: "This session has no Stream live input.",
      });
    }

    const input = await getLiveInput(session.streamLiveInputId);
    res.json({
      configured: true,
      streamReady: true,
      mock: isStreamDevMock(),
      liveSessionId: session.id,
      lectureId: session.LectureId,
      title: session.title,
      status: session.status,
      ...credentialsFromInput(input),
      obs: {
        service: "Custom",
        server: input?.rtmps?.url,
        streamKey: input?.rtmps?.streamKey,
      },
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

    if (session.status === "ready") {
      return res.json({
        ok: true,
        liveSessionId: session.id,
        lectureId: session.LectureId,
        status: "ready",
        mediaStatus: "ready",
        finalized: { ok: true, alreadyReady: true, lectureId: session.LectureId },
        message: "Recording already saved into this course lecture.",
      });
    }

    if (!ACTIVE_STATUSES.has(session.status)) {
      return res.status(400).json({ message: "Session is already closed" });
    }

    if (session.streamLiveInputId) {
      clearDisconnectGrace(session.streamLiveInputId);
    }

    if (session.streamLiveInputId && isStreamConfigured()) {
      try {
        await disableLiveInput(session.streamLiveInputId);
      } catch (error) {
        console.warn("[live-session] disable input:", error.message);
      }
    }

    await session.update({ status: "processing_vod" });
    if (session.lecture) {
      await session.lecture.update({
        mediaStatus: "processing",
        processingError: null,
      });
    }

    const finalized = await finalizeLiveSessionRecording(session.id, {
      attempts: isStreamDevMock() ? 3 : 24,
      delayMs: isStreamDevMock() ? 50 : 4000,
    });

    res.json({
      ok: true,
      liveSessionId: session.id,
      lectureId: session.LectureId,
      status: finalized.ok ? "ready" : "processing_vod",
      mediaStatus: finalized.ok ? "ready" : "processing",
      finalized,
      message: finalized.ok
        ? "Recording saved into this course lecture."
        : "Live session ending — still waiting for Stream recording. Students will see replay when it is ready.",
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

    if (session.streamLiveInputId) {
      clearDisconnectGrace(session.streamLiveInputId);
    }

    if (session.streamLiveInputId && isStreamConfigured()) {
      try {
        await disableLiveInput(session.streamLiveInputId);
      } catch (error) {
        console.warn("[live-session] disable on cancel:", error.message);
      }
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

/** Teacher/admin: all active live sessions they can control. */
export const listActiveLiveSessionsForStaff = async (req, res) => {
  try {
    requireLiveFeature();
    const where = {
      status: { [Op.in]: Array.from(ACTIVE_STATUSES) },
    };
    if (req.user?.role !== "admin") {
      where.hostUserId = req.user.id;
    }

    const sessions = await LiveSession.findAll({
      where,
      attributes: [
        "id",
        "title",
        "status",
        "LectureId",
        "SectionId",
        "CourseId",
        "hostUserId",
        "streamLiveInputId",
        "scheduledStartAt",
        "updatedAt",
      ],
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName", "originalName", "ownerUserId"],
        },
        {
          model: Lecture,
          as: "lecture",
          attributes: ["id", "cleanedName", "mediaStatus"],
        },
      ],
      order: [["updatedAt", "DESC"]],
      limit: 50,
    });

    res.json({
      sessions: sessions.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        courseId: row.CourseId,
        courseTitle:
          row.course?.cleanedName || row.course?.originalName || null,
        lectureId: row.LectureId,
        mediaStatus: row.lecture?.mediaStatus || null,
        mock: isStreamDevMock(),
        updatedAt: row.updatedAt,
      })),
      mock: isStreamDevMock(),
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[live-session] list staff active:", error);
    res
      .status(status)
      .json({ message: error.message || "Could not list live sessions" });
  }
};

/**
 * Cloudflare Stream Live notifications (connected / disconnected / errored).
 * Also accepts a compact JSON body for STREAM_DEV_MOCK local tests.
 */
export const handleStreamLiveWebhook = async (req, res) => {
  try {
    if (!isLiveLectureEnabled()) {
      return res.status(404).json({ message: "Live lectures are disabled" });
    }

    try {
      assertWebhookAuthorized(req);
    } catch (authError) {
      return res
        .status(authError.status || 401)
        .json({ message: authError.message });
    }

    const body = req.body || {};
    const eventType =
      body?.data?.event_type ||
      body?.event_type ||
      body?.event ||
      body?.type ||
      null;
    const inputId =
      body?.data?.input_id ||
      body?.input_id ||
      body?.liveInputId ||
      body?.uid ||
      null;

    if (!eventType || !inputId) {
      return res.status(400).json({ message: "event_type and input_id required" });
    }

    if (
      eventType === "live_input.connected" ||
      eventType === "connected"
    ) {
      const session = await markLiveSessionConnected(inputId);
      return res.json({ ok: true, status: session?.status || null });
    }

    if (
      eventType === "live_input.disconnected" ||
      eventType === "disconnected"
    ) {
      const session = await markLiveSessionDisconnected(inputId);
      return res.json({ ok: true, status: session?.status || null });
    }

    if (eventType === "live_input.errored" || eventType === "errored") {
      const session = await LiveSession.findOne({
        where: { streamLiveInputId: inputId },
        include: [{ model: Lecture, as: "lecture" }],
      });
      if (session) {
        await session.update({ status: "failed" });
        if (session.lecture) {
          await session.lecture.update({
            mediaStatus: "failed",
            processingError: "Stream reported a live input error",
          });
        }
      }
      return res.json({ ok: true, status: "failed" });
    }

    res.json({ ok: true, ignored: true });
  } catch (error) {
    console.error("[live-session] webhook:", error);
    res.status(500).json({ message: "Webhook handling failed" });
  }
};

export const simulateMockGoLive = async (req, res) => {
  try {
    requireLiveFeature();
    if (!isStreamDevMock()) {
      return res.status(400).json({
        message: "simulate-live is only available with STREAM_DEV_MOCK=true",
      });
    }
    const session = await loadSessionForStaff(req.params.id, req.user);
    if (!session.streamLiveInputId) {
      return res.status(409).json({ message: "No stream input on session" });
    }
    await markLiveSessionConnected(session.streamLiveInputId);
    res.json({ ok: true, status: "live" });
  } catch (error) {
    const status = error.status || 500;
    res
      .status(status)
      .json({ message: error.message || "Could not simulate live" });
  }
};
