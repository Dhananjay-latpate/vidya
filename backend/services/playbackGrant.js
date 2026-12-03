import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { getCdnUrlForKey } from "../utils/objectStorage.js";
import { canPlayLecture } from "./entitlement.js";
import { hlsPlaybackUrl } from "./r2HlsPlayback.js";

export const issuePlaybackGrant = async (user, lectureId) => {
  const { lecture } = await canPlayLecture(user, lectureId);
  const config = storageConfig();
  const expiresAt = new Date(
    Date.now() + config.signTtlSeconds * 1000,
  ).toISOString();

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