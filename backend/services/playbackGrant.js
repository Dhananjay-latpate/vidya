import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { getSignedObjectUrl, getCdnUrlForKey } from "../utils/objectStorage.js";
import { canPlayLecture } from "./entitlement.js";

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
    const manifestUrl = await getSignedObjectUrl(lecture.hlsManifestKey);
    const cdnBase = getCdnUrlForKey(lecture.hlsManifestKey);

    return {
      mode: cdnBase ? "hls-cdn" : "hls-signed",
      manifestUrl: cdnBase || manifestUrl,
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