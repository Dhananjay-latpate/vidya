import path from "path";
import { getObjectBody, getObjectStream } from "../utils/objectStorage.js";

const prefixForLecture = (lectureId) => `lectures/${lectureId}/hls`;

export const hlsPlaybackUrl = (lectureId, relativePath = "master.m3u8") => {
  const clean = relativePath.replace(/^\/+/, "");
  return `/api/course/playback/hls/${lectureId}/${clean}`;
};

export const objectKeyForHlsPath = (lectureId, relativePath) => {
  const clean = relativePath.replace(/^\/+/, "");
  return `${prefixForLecture(lectureId)}/${clean}`;
};

/** Rewrite media lines in an m3u8 so clients stay on the authenticated API. */
export const rewriteHlsPlaylist = (content, lectureId, playlistRelative) => {
  const dir = path.posix.dirname(playlistRelative);
  const lines = content.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        return line;
      }
      const nested =
        dir && dir !== "."
          ? path.posix.join(dir, trimmed)
          : trimmed;
      return hlsPlaybackUrl(lectureId, nested);
    })
    .join("\n");
};

export const fetchHlsPlaylist = async (lectureId, relativePath) => {
  const key = objectKeyForHlsPath(lectureId, relativePath);
  return getObjectBody(key);
};

export const streamHlsSegment = async (lectureId, relativePath) => {
  const key = objectKeyForHlsPath(lectureId, relativePath);
  return getObjectStream(key);
};