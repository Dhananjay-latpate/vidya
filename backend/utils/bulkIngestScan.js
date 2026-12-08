import path from "path";
import { promises as fsp } from "fs";

export const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".avi",
  ".mov",
  ".webm",
]);

export const titleFromFilename = (filename) => {
  const base = path.basename(filename, path.extname(filename));
  return (
    base
      .replace(/^\d+[\s._-]*/, "")
      .replace(/[_]+/g, " ")
      .trim() || "Lecture"
  );
};

export const scanVideoFiles = async (sourceRoot, options = {}) => {
  const root = path.resolve(sourceRoot);
  const recursive = options.recursive !== false;
  const extensions = options.extensions || VIDEO_EXTENSIONS;
  const results = [];

  const walk = async (dir, relativeDir = "") => {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const absolute = path.join(dir, entry.name);
      const relative = relativeDir
        ? path.join(relativeDir, entry.name)
        : entry.name;

      if (entry.isDirectory()) {
        if (recursive) await walk(absolute, relative);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!extensions.has(ext)) continue;

      const stats = await fsp.stat(absolute);
      results.push({
        absolutePath: absolute,
        relativePath: relative.split(path.sep).join("/"),
        filename: entry.name,
        title: titleFromFilename(entry.name),
        ext,
        size: stats.size,
        sectionHint: relativeDir
          ? relativeDir.split(path.sep)[0]
          : options.defaultSection || null,
      });
    }
  };

  await walk(root);
  return results;
};

export const loadIngestState = async (statePath) => {
  try {
    const raw = await fsp.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { completed: {}, failed: {} };
    }
    return {
      completed: parsed.completed || {},
      failed: parsed.failed || {},
    };
  } catch (error) {
    if (error.code === "ENOENT") return { completed: {}, failed: {} };
    throw error;
  }
};

export const saveIngestState = async (statePath, state) => {
  await fsp.writeFile(
    statePath,
    `${JSON.stringify(state, null, 2)}\n`,
    "utf8",
  );
};

export const formatBytes = (bytes) => {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`;
};
