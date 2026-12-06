import { Lecture, LiveSession } from "../models/index.js";
import {
  findReadyRecording,
  isStreamConfigured,
} from "./cloudflareStream.js";
import {
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const finalizeLiveSessionRecording = async (
  liveSessionId,
  { attempts = 12, delayMs = 2500 } = {},
) => {
  const session = await LiveSession.findByPk(liveSessionId, {
    include: [{ model: Lecture, as: "lecture" }],
  });
  if (!session) return { ok: false, reason: "missing_session" };
  if (session.status === "ready") {
    return { ok: true, alreadyReady: true, lectureId: session.LectureId };
  }
  if (!session.streamLiveInputId || !isStreamConfigured()) {
    await session.update({ status: "failed" });
    if (session.lecture) {
      await session.lecture.update({
        mediaStatus: "failed",
        processingError:
          "Cloudflare Stream is not configured — enable Stream or STREAM_DEV_MOCK for local tests",
      });
    }
    return { ok: false, reason: "stream_unconfigured" };
  }

  let recording = null;
  for (let i = 0; i < attempts; i += 1) {
    recording = await findReadyRecording(session.streamLiveInputId);
    if (
      recording &&
      (recording.readyToStream ||
        recording.status?.state === "ready" ||
        recording.status === "ready")
    ) {
      break;
    }
    recording = null;
    await sleep(delayMs);
  }

  if (!recording) {
    // Keep processing_vod so webhooks / a later End retry can still finalize.
    // Hard-failing here would strand large classes when Stream is slow.
    await session.update({ status: "processing_vod" });
    if (session.lecture) {
      await session.lecture.update({
        mediaStatus: "processing",
        processingError:
          "Waiting for Cloudflare Stream recording to become ready",
      });
    }
    return { ok: false, reason: "timeout" };
  }

  const duration = Number(recording.duration || 0) || 0;
  await session.update({
    status: "ready",
    streamVideoId: recording.uid,
  });

  if (session.lecture) {
    const previousMeta =
      (session.lecture.qualityMetadata &&
        typeof session.lecture.qualityMetadata === "object" &&
        session.lecture.qualityMetadata) ||
      {};
    await session.lecture.update({
      mediaStatus: "ready",
      publishStatus: "published",
      storageProvider: "stream",
      duration,
      processingError: null,
      qualityMetadata: {
        ...previousMeta,
        live: false,
        source: "cloudflare-stream",
        liveSessionId: session.id,
        streamVideoId: recording.uid,
        streamLiveInputId: session.streamLiveInputId,
      },
    });
    if (session.SectionId) await updateSectionDuration(session.SectionId);
    if (session.CourseId) await updateCourseDuration(session.CourseId);
  }

  return {
    ok: true,
    lectureId: session.LectureId,
    streamVideoId: recording.uid,
    duration,
  };
};

export const markLiveSessionConnected = async (streamLiveInputId) => {
  const session = await LiveSession.findOne({
    where: { streamLiveInputId },
    include: [{ model: Lecture, as: "lecture" }],
  });
  if (!session) return null;
  await session.update({ status: "live" });
  if (session.lecture) {
    await session.lecture.update({
      mediaStatus: "live",
      processingError: null,
    });
  }
  return session;
};

export const markLiveSessionDisconnected = async (streamLiveInputId) => {
  const session = await LiveSession.findOne({
    where: { streamLiveInputId },
    include: [{ model: Lecture, as: "lecture" }],
  });
  if (!session) return null;
  if (session.status === "ready") return session;
  await session.update({ status: "processing_vod" });
  if (session.lecture) {
    await session.lecture.update({
      mediaStatus: "processing",
      processingError: null,
    });
  }
  // Fire-and-forget finalize; callers may also await explicitly.
  finalizeLiveSessionRecording(session.id).catch((error) => {
    console.error("[live-session] finalize after disconnect:", error);
  });
  return session;
};
