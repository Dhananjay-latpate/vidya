import fs, { promises as fsp } from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { ffmpegPath, probeMedia } from "./transcode.js";

const execFileAsync = promisify(execFile);

const DIRECT_VIDEO_CODECS = new Set(["h264", "avc1"]);
const DIRECT_AUDIO_CODECS = new Set(["aac", "mp4a"]);

export const isH264Aac = (metadata) => {
  if (!metadata) return false;
  const video = String(metadata.videoCodec || "").toLowerCase();
  if (!DIRECT_VIDEO_CODECS.has(video) && !video.includes("264")) return false;
  if (!metadata.hasAudio) return true;
  const audio = String(metadata.audioCodec || "").toLowerCase();
  return DIRECT_AUDIO_CODECS.has(audio) || audio.includes("aac");
};

export const getStreamingAdvice = async (metadata, profiles) => {
  const direct = profiles.find((profile) => profile.kind === "direct");
  const { getFreeDiskBytes, isLowDisk } = await import("./diskSpace.js");
  const freeBytes = await getFreeDiskBytes();
  const lowDisk = isLowDisk(freeBytes);
  const shortClip = Number(metadata.duration) > 0 && metadata.duration < 900;
  const mobileReady = isH264Aac(metadata);

  const preferDirect = Boolean(direct) && (lowDisk || shortClip || mobileReady);

  let autoProfileId = "direct";
  if (!preferDirect) {
    const { resolveAutoProfile } = await import("./transcode.js");
    autoProfileId = resolveAutoProfile(profiles)?.id || "480p";
  }

  return {
    preferDirect,
    autoProfileId,
    lowDisk,
    freeBytes,
    mobileReady,
  };
};

export const optimizeVideoForStreaming = async (inputPath) => {
  if (!inputPath || !fs.existsSync(inputPath)) return inputPath;

  const metadata = await probeMedia(inputPath, { force: true });
  if (!metadata) return inputPath;

  const dir = path.dirname(inputPath);
  const base = path.basename(inputPath, path.extname(inputPath));
  const tempPath = path.join(dir, `${base}.stream-prep.mp4`);

  try {
    const copyOnly = isH264Aac(metadata);
    // iPhone uploads often add a second spatial-audio track (apac) that breaks
    // wholesale "-c copy" remux; map only the primary video + first audio.
    const args = copyOnly
      ? [
          "-y",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-dn",
          "-sn",
          "-c:v",
          "copy",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          tempPath,
        ]
      : [
          "-y",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-map",
          "0:a?",
          "-c:v",
          "libx264",
          "-profile:v",
          "main",
          "-pix_fmt",
          "yuv420p",
          "-preset",
          "fast",
          "-crf",
          "23",
          "-maxrate",
          "2500k",
          "-bufsize",
          "5000k",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-ac",
          "2",
          "-movflags",
          "+faststart",
          tempPath,
        ];

    await execFileAsync(ffmpegPath, args, {
      timeout: 60 * 60 * 1000,
      maxBuffer: 20 * 1024 * 1024,
    });

    await fsp.rename(tempPath, inputPath);
    await probeMedia(inputPath, { force: true });
    console.log(
      `[stream] optimized ${path.basename(inputPath)} (${copyOnly ? "faststart remux" : "h264/aac transcode"})`,
    );
    return inputPath;
  } catch (error) {
    try {
      await fsp.unlink(tempPath);
    } catch {
      /* ignore */
    }
    console.error(
      `[stream] failed to optimize ${inputPath}:`,
      error.message || error,
    );
    return inputPath;
  }
};