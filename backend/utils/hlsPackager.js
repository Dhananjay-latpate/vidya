import fs, { promises as fsp } from "fs";
import path from "path";
import { spawn } from "child_process";
import {
  ffmpegPath,
  getVideoEncoder,
  getQualityProfiles,
  resolveProfile,
  hlsSegmentDuration,
  buildHlsArgs,
} from "./transcode.js";
import { putObject } from "./objectStorage.js";

const EDU_PROFILES = ["360p", "480p", "720p"];

const runFfmpeg = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 32_768) stderr = stderr.slice(-32_768);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
    });
  });

const vodHlsArgs = (options) => {
  const built = buildHlsArgs(options);
  const args = [...built.args];
  const vodIndex = args.indexOf("event");
  if (vodIndex !== -1) args[vodIndex] = "vod";
  return { args, seek: built.seek };
};

const contentTypeFor = (filename) => {
  if (filename.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (filename.endsWith(".ts")) return "video/mp2t";
  return "application/octet-stream";
};

const walkFiles = async (dir) => {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else {
      files.push(full);
    }
  }
  return files;
};

const uploadTree = async (localRoot, objectPrefix) => {
  const files = await walkFiles(localRoot);
  for (const filePath of files) {
    const relative = path.relative(localRoot, filePath).split(path.sep).join("/");
    const key = `${objectPrefix}/${relative}`;
    await putObject(key, fs.createReadStream(filePath), contentTypeFor(filePath));
  }
  return files.length;
};

const buildMasterPlaylist = (variants) => {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const variant of variants) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${variant.bandwidth},RESOLUTION=${variant.width}x${variant.height}`,
    );
    lines.push(`${variant.id}/index.m3u8`);
  }
  lines.push("");
  return lines.join("\n");
};

export const packageLectureHls = async (inputPath, lectureId, workRoot) => {
  const quality = await getQualityProfiles(inputPath);
  if (!quality?.metadata) {
    throw new Error("Unable to probe video");
  }

  const encoder = await getVideoEncoder();
  const variants = [];
  const tempDir = path.join(workRoot, `hls-${lectureId}`);
  await fsp.rm(tempDir, { recursive: true, force: true });
  await fsp.mkdir(tempDir, { recursive: true });

  for (const profileId of EDU_PROFILES) {
    const profile = resolveProfile(quality.profiles, profileId);
    if (!profile || profile.kind !== "transcode") continue;

    const variantDir = path.join(tempDir, profileId);
    await fsp.mkdir(variantDir, { recursive: true });
    const playlistPath = path.join(variantDir, "index.m3u8");
    const segmentPattern = path.join(variantDir, "seg%05d.ts");

    const { args } = vodHlsArgs({
      input: inputPath,
      profile,
      metadata: quality.metadata,
      encoder,
      start: 0,
      segmentDuration: hlsSegmentDuration,
      playlistPath,
      segmentFilename: segmentPattern,
    });

    await runFfmpeg(args);

    const playlist = await fsp.readFile(playlistPath, "utf8");
    if (!playlist.includes("#EXTM3U")) {
      throw new Error(`Invalid playlist for ${profileId}`);
    }

    variants.push({
      id: profileId,
      bandwidth: profile.bitrate + 128000,
      width: profile.width || Math.round((profile.height * 16) / 9),
      height: profile.height,
    });
  }

  if (!variants.length) {
    throw new Error("No renditions were generated");
  }

  const master = buildMasterPlaylist(variants);
  const masterPath = path.join(tempDir, "master.m3u8");
  await fsp.writeFile(masterPath, master, "utf8");

  const objectPrefix = `lectures/${lectureId}/hls`;
  const uploaded = await uploadTree(tempDir, objectPrefix);
  await fsp.rm(tempDir, { recursive: true, force: true });

  return {
    hlsManifestKey: `${objectPrefix}/master.m3u8`,
    qualityMetadata: variants.map((variant) => ({
      id: variant.id,
      height: variant.height,
      bandwidth: variant.bandwidth,
    })),
    uploadedObjects: uploaded,
  };
};