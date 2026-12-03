import fs, { promises as fsp } from "fs";
import { DATA_PATH } from "../config/path.js";

const LOW_DISK_BYTES = 700 * 1024 * 1024;

export const getFreeDiskBytes = async (targetPath = DATA_PATH) => {
  try {
    await fsp.mkdir(targetPath, { recursive: true });
    const stats = await fsp.statfs(targetPath);
    const free = Number(stats.bavail) * Number(stats.bsize);
    return Number.isFinite(free) && free > 0 ? free : null;
  } catch {
    return null;
  }
};

export const isLowDisk = (freeBytes) =>
  freeBytes !== null && freeBytes < LOW_DISK_BYTES;