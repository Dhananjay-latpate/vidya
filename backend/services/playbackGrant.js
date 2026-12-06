import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { getCdnUrlForKey } from "../utils/objectStorage.js";
import { canPlayLecture } from "./entitlement.js";
import { hlsPlaybackUrl } from "./r2HlsPlayback.js";
import { LiveSession } from "../models/index.js";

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
    if (liveSession.status === "live" && liveSession.streamLiveInputId) {
      return {
        mode: "live-hls",
        lectureId: lecture.id,
        liveSessionId: liveSession.id,
        expiresAt,
        status: liveSession.status,
        message:
          "Live playback URL minting lands in phase L1 — Stream input is linked.",
      };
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
          : "Waiting for the teacher to start broadcasting.",
    };
  }

  if (
    lecture.storageProvider === "stream" &&
    lecture.mediaStatus === "ready" &&
    lecture.qualityMetadata?.streamVideoId
  ) {
    return {
      mode: "stream-vod",
      lectureId: lecture.id,
      streamVideoId: lecture.qualityMetadata.streamVideoId,
      expiresAt,
      message: "Stream VOD signed URL minting lands in phase L1.",
    };
  }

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

    // Private R2: single presigned URLs break HLS child playlists/segments.
    // Route playback through the API so every .m3u8/.ts stays authenticated.
    return {
      mode: "hls-api",
      manifestUrl: hlsPlaybackUrl(lecture.id, "master.m3u8"),
      expiresAt,
      qualities: lecture.qualityMetadata || null,
      lectureId: lecture.id,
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
