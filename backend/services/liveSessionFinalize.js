import { Lecture, LiveSession } from "../models/index.js";
import {
  isLiveArchiveToR2Enabled,
  streamDisconnectGraceMs,
} from "../config/features.js";
import {
  findReadyRecording,
  isStreamConfigured,
} from "./cloudflareStream.js";
import {
  updateCourseDuration,
  updateSectionDuration,
} from "../controllers/courseController.js";
import { archiveLiveLectureToR2 } from "./liveSessionArchive.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** In-process reconnect grace timers (per live input). */
const disconnectTimers = new Map();

export const clearDisconnectGrace = (streamLiveInputId) => {
  const timer = disconnectTimers.get(streamLiveInputId);
  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(streamLiveInputId);
  }
};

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

  if (isLiveArchiveToR2Enabled()) {
    archiveLiveLectureToR2(session.LectureId, recording.uid).catch((error) => {
      console.error("[live-session] archive after finalize:", error);
    });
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

  // OBS reconnect within Stream timeoutSeconds — cancel pending finalize.
  clearDisconnectGrace(streamLiveInputId);

  await session.update({ status: "live" });
  if (session.lecture) {
    await session.lecture.update({
      mediaStatus: "live",
      processingError: null,
    });
  }
  return session;
};

export const markLiveSessionDisconnected = async (
  streamLiveInputId,
  { immediate = false } = {},
) => {
  const session = await LiveSession.findOne({
    where: { streamLiveInputId },
    include: [{ model: Lecture, as: "lecture" }],
  });
  if (!session) return null;
  if (session.status === "ready" || session.status === "failed") {
    return session;
  }

  const graceMs = immediate ? 0 : streamDisconnectGraceMs();

  if (graceMs <= 0) {
    clearDisconnectGrace(streamLiveInputId);
    await session.update({ status: "processing_vod" });
    if (session.lecture) {
      await session.lecture.update({
        mediaStatus: "processing",
        processingError: null,
      });
    }
    finalizeLiveSessionRecording(session.id).catch((error) => {
      console.error("[live-session] finalize after disconnect:", error);
    });
    return session;
  }

  // Brief OBS drops stay "ending" (still treat as live for grants) until grace.
  await session.update({ status: "ending" });
  if (session.lecture) {
    await session.lecture.update({
      mediaStatus: "live",
      processingError: null,
    });
  }

  clearDisconnectGrace(streamLiveInputId);
  const timer = setTimeout(async () => {
    disconnectTimers.delete(streamLiveInputId);
    try {
      const latest = await LiveSession.findOne({
        where: { streamLiveInputId },
        include: [{ model: Lecture, as: "lecture" }],
      });
      if (!latest || latest.status === "ready" || latest.status === "live") {
        return;
      }
      await latest.update({ status: "processing_vod" });
      if (latest.lecture) {
        await latest.lecture.update({
          mediaStatus: "processing",
          processingError: null,
        });
      }
      await finalizeLiveSessionRecording(latest.id);
    } catch (error) {
      console.error("[live-session] grace finalize:", error);
    }
  }, graceMs);
  disconnectTimers.set(streamLiveInputId, timer);

  return session;
};
