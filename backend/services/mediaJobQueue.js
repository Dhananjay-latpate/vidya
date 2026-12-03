import { Op } from "sequelize";
import { Lecture } from "../models/index.js";

export const defaultStaleProcessingMs = () =>
  Number(process.env.MEDIA_WORKER_STALE_PROCESSING_MS || 2 * 60 * 60 * 1000);

/** @param {number} nowMs @param {number} staleMs */
export const staleProcessingCutoff = (nowMs, staleMs) =>
  new Date(nowMs - staleMs);

/**
 * Reset lectures stuck in `processing` after a deploy crash or worker OOM.
 * @returns {Promise<{ requeued: number }>}
 */
export const requeueStaleProcessingJobs = async (
  staleMs = defaultStaleProcessingMs(),
) => {
  if (!Number.isFinite(staleMs) || staleMs <= 0) {
    return { requeued: 0 };
  }
  const cutoff = staleProcessingCutoff(Date.now(), staleMs);
  const [requeued] = await Lecture.update(
    {
      mediaStatus: "pending",
      processingError: "Processing timed out; queued for retry",
    },
    {
      where: {
        mediaStatus: "processing",
        updatedAt: { [Op.lt]: cutoff },
      },
    },
  );
  return { requeued: requeued ?? 0 };
};

/**
 * @param {number} lectureId
 * @returns {Promise<boolean>}
 */
export const claimLectureForProcessing = async (lectureId) => {
  const [claimed] = await Lecture.update(
    { mediaStatus: "processing", processingError: null },
    { where: { id: lectureId, mediaStatus: "pending" } },
  );
  return (claimed ?? 0) > 0;
};