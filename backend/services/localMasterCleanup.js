import fs from "fs";

const truthy = (value) =>
  ["1", "true", "yes", "on"].includes(String(value || "").toLowerCase());

export const shouldDeleteLocalMasterAfterCloud = () =>
  truthy(process.env.STORAGE_DELETE_LOCAL_MASTER);

/**
 * Remove the on-disk master after R2 has canonical HLS (and optional master).
 * Keeps catalog path row; player uses hls-api/hls-cdn, not local stream.
 */
export const maybeDeleteLocalMaster = async (lecture) => {
  if (!shouldDeleteLocalMasterAfterCloud()) return false;
  if (!lecture?.path || !lecture.hlsManifestKey) return false;
  if (!fs.existsSync(lecture.path)) return false;

  try {
    const stat = fs.statSync(lecture.path);
    if (!stat.isFile() || stat.size < 1024) return false;
    fs.unlinkSync(lecture.path);
    console.log(
      `[media] deleted local master after cloud ready: ${lecture.path}`,
    );
    return true;
  } catch (error) {
    console.error("[media] local master delete failed:", error);
    return false;
  }
};