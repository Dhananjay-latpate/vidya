import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { getCdnUrlForKey } from "../utils/objectStorage.js";
import { canPlayLecture } from "./entitlement.js";
import { hlsPlaybackUrl } from "./r2HlsPlayback.js";
import { LiveSession } from "../models/index.js";
import {
  isStreamConfigured,
  mintSignedPlaybackToken,
} from "./cloudflareStream.js";

const LIVE_SESSION_ACTIVE = new Set([
  "scheduled",
  "waiting",
  "live",
  "ending",
  "processing_vod",
]);

export const issuePlaybackGrant = async (user, lectureId) => {
  const { lecture } = await canPlayLecture(user, lectureId);
  const config = storageConfig();
  const expiresAt = new Date(
    Date.now() + config.signTtlSeconds * 1000,
  ).toISOString();

  const liveSession = await LiveSession.findOne({
    where: { LectureId: lecture.id },
    order: [["updatedAt", "DESC"]],
  });

  if (
    liveSession &&
    LIVE_SESSION_ACTIVE.has(liveSession.status) &&
    (lecture.mediaStatus === "live" || lecture.mediaStatus === "processing")
  ) {
    if (
      (liveSession.status === "live" || liveSession.status === "ending") &&
      liveSession.streamLiveInputId &&
      isStreamConfigured()
    ) {
      try {
        const signed = await mintSignedPlaybackToken(
          liveSession.streamLiveInputId,
          config.signTtlSeconds,
        );
        return {
          mode: "live-hls",
          lectureId: lecture.id,
          liveSessionId: liveSession.id,
          manifestUrl: signed.manifestUrl,
          expiresAt: signed.expiresAt || expiresAt,
          status: liveSession.status,
        };
      } catch (error) {
        console.error("[playback-grant] live token:", error);
        return {
          mode: "live-pending",
          lectureId: lecture.id,
          liveSessionId: liveSession.id,
          expiresAt,
          status: liveSession.status,
          mediaStatus: lecture.mediaStatus,
          message:
            liveSession.status === "ending"
              ? "Reconnecting — lecture continues shortly…"
              : "Live stream is starting — retry in a moment.",
        };
      }
    }

    return {
      mode: "live-pending",
      lectureId: lecture.id,
      liveSessionId: liveSession.id,
      expiresAt,
      status: liveSession.status,
      mediaStatus: lecture.mediaStatus,
      message:
        liveSession.status === "processing_vod" ||
        lecture.mediaStatus === "processing"
          ? "Saving lecture into this course…"
          : liveSession.status === "ending"
            ? "Reconnecting — lecture continues shortly…"
            : "Waiting for the teacher to start broadcasting.",
    };
  }

  const streamVideoId =
    lecture.qualityMetadata?.streamVideoId || liveSession?.streamVideoId;

  // Prefer packed R2 HLS once Path B archive finishes.
  if (
    isObjectStorageEnabled() &&
    lecture.hlsManifestKey &&
    lecture.mediaStatus === "ready"
  ) {
    const cdnUrl = getCdnUrlForKey(lecture.hlsManifestKey);
    if (cdnUrl) {
      return {
        mode: "hls-cdn",
        manifestUrl: cdnUrl,
        expiresAt,
        qualities: lecture.qualityMetadata || null,
        lectureId: lecture.id,
      };
    }

    return {
      mode: "hls-api",
      manifestUrl: hlsPlaybackUrl(lecture.id, "master.m3u8"),
      expiresAt,
      qualities: lecture.qualityMetadata || null,
      lectureId: lecture.id,
    };
  }

  // Stream VOD (including while Path B archive is still packing to R2).
  if (
    streamVideoId &&
    isStreamConfigured() &&
    (lecture.storageProvider === "stream" ||
      lecture.qualityMetadata?.archive ||
      lecture.mediaStatus === "ready" ||
      lecture.mediaStatus === "pending" ||
      lecture.mediaStatus === "processing")
  ) {
    const signed = await mintSignedPlaybackToken(
      streamVideoId,
      config.signTtlSeconds,
    );
    return {
      mode: "stream-vod",
      lectureId: lecture.id,
      streamVideoId,
      manifestUrl: signed.manifestUrl,
      expiresAt: signed.expiresAt || expiresAt,
      archiving: Boolean(
        lecture.qualityMetadata?.archive &&
          !lecture.hlsManifestKey &&
          lecture.mediaStatus !== "ready",
      ),
    };
  }

  return {
    mode: "legacy-api",
    expiresAt,
    lectureId: lecture.id,
    qualitiesPath: `/api/course/qualities/${lecture.id}`,
    useTokenQuery: true,
  };
};
