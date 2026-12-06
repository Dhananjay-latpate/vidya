import { createWriteStream } from "fs";
import { promises as fsp } from "fs";
import path from "path";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { DATA_PATH } from "../config/path.js";
import {
  isLiveArchiveToR2Enabled,
  isObjectStorageEnabled,
} from "../config/features.js";
import { Lecture } from "../models/index.js";
import {
  isStreamDevMock,
  waitForMp4DownloadUrl,
} from "./cloudflareStream.js";
import { putObject } from "../utils/objectStorage.js";
import { markLecturePendingById } from "./mediaPipeline.js";

const masterObjectKey = (lectureId) => `lectures/${lectureId}/master.mp4`;

/**
 * Path B: after Stream VOD is ready, pull MP4 into R2 and queue the existing
 * media-worker HLS pack. Playback stays on Stream until HLS is ready.
 */
export const archiveLiveLectureToR2 = async (lectureId, streamVideoId) => {
  if (!lectureId || !streamVideoId) {
    return { ok: false, reason: "missing_ids" };
  }
  if (!isLiveArchiveToR2Enabled()) {
    return { ok: false, reason: "archive_disabled" };
  }
  if (!isObjectStorageEnabled() && !isStreamDevMock()) {
    return { ok: false, reason: "storage_disabled" };
  }

  const lecture = await Lecture.findByPk(lectureId);
  if (!lecture) return { ok: false, reason: "missing_lecture" };

  const previousMeta =
    (lecture.qualityMetadata &&
      typeof lecture.qualityMetadata === "object" &&
      lecture.qualityMetadata) ||
    {};

  await lecture.update({
    qualityMetadata: {
      ...previousMeta,
      streamVideoId,
      archive: {
        status: "downloading",
        startedAt: new Date().toISOString(),
      },
    },
  });

  try {
    const downloadUrl = await waitForMp4DownloadUrl(streamVideoId, {
      attempts: isStreamDevMock() ? 2 : 24,
      delayMs: isStreamDevMock() ? 20 : 4000,
    });

    const objectKey = masterObjectKey(lectureId);

    if (isStreamDevMock() && !isObjectStorageEnabled()) {
      // Local mock without R2: mark archive skipped but keep Stream VOD.
      await lecture.update({
        qualityMetadata: {
          ...previousMeta,
          streamVideoId,
          archive: {
            status: "skipped_no_r2",
            downloadUrl,
            finishedAt: new Date().toISOString(),
          },
        },
      });
      return { ok: true, skipped: true, reason: "mock_without_r2", downloadUrl };
    }

    const workDir = path.join(DATA_PATH, "media-work");
    await fsp.mkdir(workDir, { recursive: true });
    const tempPath = path.join(workDir, `${lectureId}-stream-archive.mp4`);

    if (isStreamDevMock()) {
      // Tiny placeholder MP4 bytes so putObject has a body in mock+R2 tests.
      await fsp.writeFile(tempPath, Buffer.from("mock-stream-archive"));
    } else {
      const response = await fetch(downloadUrl);
      if (!response.ok || !response.body) {
        throw new Error(
          `Failed to download Stream MP4 (${response.status})`,
        );
      }
      await pipeline(
        Readable.fromWeb(response.body),
        createWriteStream(tempPath),
      );
    }

    const body = await fsp.readFile(tempPath);
    await putObject(objectKey, body, "video/mp4");
    try {
      await fsp.unlink(tempPath);
    } catch {
      /* ignore */
    }

    await lecture.update({
      objectKey,
      qualityMetadata: {
        ...previousMeta,
        streamVideoId,
        archive: {
          status: "queued",
          objectKey,
          finishedAt: new Date().toISOString(),
        },
      },
    });

    // Queue HLS pack; playbackGrant keeps stream-vod until hlsManifestKey exists.
    await markLecturePendingById(lectureId, objectKey);
    await lecture.reload();
    await lecture.update({
      qualityMetadata: {
        ...(lecture.qualityMetadata || {}),
        streamVideoId,
        archive: {
          status: "queued",
          objectKey,
          finishedAt: new Date().toISOString(),
        },
      },
    });

    return { ok: true, objectKey, lectureId };
  } catch (error) {
    console.error("[live-archive] failed:", error);
    const current = await Lecture.findByPk(lectureId);
    if (current) {
      const meta =
        (current.qualityMetadata &&
          typeof current.qualityMetadata === "object" &&
          current.qualityMetadata) ||
        {};
      await current.update({
        qualityMetadata: {
          ...meta,
          streamVideoId,
          archive: {
            status: "failed",
            error: error.message || "Archive failed",
            finishedAt: new Date().toISOString(),
          },
        },
      });
    }
    return { ok: false, reason: "archive_failed", error: error.message };
  }
};
