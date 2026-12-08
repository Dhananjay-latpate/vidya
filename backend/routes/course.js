import { Router } from "express";
import { Op } from "sequelize";
import { isAuthenticated, verifyQueryToken } from "../middleware/owner.js";
import {
  Category,
  Course,
  Lecture,
  LectureProgress,
  Section,
  TrackingSystem,
  Instructor,
  PathFile,
  User,
  TagsAndBookmark,
  CourseProgress,
} from "../models/index.js";
import fs, { promises as fsp } from "fs";
import path from "path";
import {
  getQualityProfiles,
  resolveProfile,
  resolveAutoProfile,
  getVideoEncoder,
  spawnTranscode,
} from "../utils/transcode.js";
import {
  openHlsSession,
  getHlsSession,
  sendHlsPlaylist,
  sendHlsSegment,
} from "../utils/hlsSession.js";
import { getStreamingAdvice } from "../utils/streamPrepare.js";
import {
  assertCanViewCourse,
  canPlayLecture,
  filterLecturesForUser,
  listVisibleCoursesWhere,
} from "../services/entitlement.js";
import { requireLecturePlayback } from "../middleware/entitlement.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { issuePlaybackGrant } from "../services/playbackGrant.js";

const grantRateLimit = createRateLimiter({
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_GRANT_PER_MIN || 120),
  keyPrefix: "grant",
  message: "Too many playback grants — retry shortly",
});

const progressRateLimit = createRateLimiter({
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_PROGRESS_PER_MIN || 180),
  keyPrefix: "progress",
  message: "Too many progress updates — retry shortly",
});
import { listActiveLiveSessionsForCourse } from "../services/liveSessionService.js";
const router = Router();

const filterCourseSyllabus = (courseData, user) => {
  if (!courseData?.sections) return courseData;
  for (const section of courseData.sections) {
    if (Array.isArray(section.lectures)) {
      section.lectures = filterLecturesForUser(
        section.lectures,
        user,
        courseData,
      );
    }
  }
  return courseData;
};
const videoQualityPattern = /^(direct|auto|original|\d{3,4}p)$/;
const convertSRTToWebVTT = (srtContent) => {
  return [
    "WEBVTT\n",
    ...srtContent
      .trim()
      .replace(/\r\n/g, "\n")
      .split(/\n{2,}/)
      .map((cue) => {
        const lines = cue.split("\n").filter((l) => l.trim());
        if (lines.length < 3) return null;
        const timecode = lines[1]
          .replace(/,/g, ".")
          .replace(/(\d+:\d+:\d+).(\d+)/g, "$1.$2")
          .replace(/ /g, "");
        return `${timecode}\n${lines.slice(2).join("\n")}`;
      })
      .filter(Boolean),
  ].join("\n\n");
};

const timestampToSeconds = (timestamp) => {
  const match = timestamp
    .trim()
    .match(/^(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})$/);
  if (!match) return null;
  const [, hours = "0", minutes, seconds, milliseconds] = match;
  return (
    parseInt(hours, 10) * 3600 +
    parseInt(minutes, 10) * 60 +
    parseInt(seconds, 10) +
    parseInt(milliseconds, 10) / 1000
  );
};

const secondsToTimestamp = (seconds) => {
  const totalMs = Math.round(Math.max(0, seconds) * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const milliseconds = totalMs % 1000;
  return [
    String(hours).padStart(2, "0"),
    String(minutes).padStart(2, "0"),
    `${String(secs).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`,
  ].join(":");
};

const shiftWebVTT = (content, offset) => {
  if (!offset || offset <= 0) return content;

  const [header, ...cues] = content.trim().split(/\n{2,}/);
  const shiftedCues = cues
    .map((cue) => {
      const lines = cue.split("\n");
      const timingIndex = lines.findIndex((line) => line.includes("-->"));
      if (timingIndex === -1) return null;

      const [startRaw, endRaw] = lines[timingIndex]
        .split("-->")
        .map((value) => value.trim().split(/\s+/)[0]);
      const start = timestampToSeconds(startRaw);
      const end = timestampToSeconds(endRaw);
      if (start === null || end === null) return null;

      const shiftedStart = start - offset;
      const shiftedEnd = end - offset;
      if (shiftedEnd <= 0) return null;

      lines[timingIndex] = `${secondsToTimestamp(Math.max(0, shiftedStart))} --> ${secondsToTimestamp(shiftedEnd)}`;
      return lines.join("\n");
    })
    .filter(Boolean);

  return [header, ...shiftedCues].join("\n\n");
};

const streamVideoFile = (req, res, videoPath) => {
  const stat = fs.statSync(videoPath);
  const fileSize = Number(stat.size) || 0;
  // Empty studio placeholders (live slots) must not crash the process.
  if (fileSize <= 0) {
    res.status(404).json({
      message: "Video bytes are not available on disk for this lecture",
    });
    return;
  }
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start ||
      start >= fileSize
    ) {
      res.status(416).set("Content-Range", `bytes */${fileSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;

    const stream = fs.createReadStream(videoPath, { start, end });

    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": "video/mp4",
    });

    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    "Content-Length": fileSize,
    "Accept-Ranges": "bytes",
    "Content-Type": "video/mp4",
  });

  fs.createReadStream(videoPath).pipe(res);
};

const findVideoLecture = async (lectureId) => {
  const lecture = await Lecture.findByPk(lectureId);
  if (!lecture?.path || !fs.existsSync(lecture.path)) return null;
  return lecture;
};

router.get(
  /^\/playback\/hls\/([^/]+)\/(.*)$/,
  isAuthenticated,
  async (req, res) => {
    const lectureId = req.params[0];
    const relativePath = req.params[1] || "master.m3u8";
    try {
      const { lecture } = await canPlayLecture(req.user, lectureId);
      if (!lecture.hlsManifestKey || lecture.mediaStatus !== "ready") {
        return res.status(404).json({ message: "Cloud HLS not ready" });
      }

      const {
        fetchHlsPlaylist,
        rewriteHlsPlaylist,
        streamHlsSegment,
      } = await import("../services/r2HlsPlayback.js");

      if (relativePath.endsWith(".m3u8")) {
        const raw = await fetchHlsPlaylist(lectureId, relativePath);
        const body = rewriteHlsPlaylist(raw, lectureId, relativePath);
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
        res.setHeader("Cache-Control", "private, no-cache");
        return res.send(body);
      }

      const stream = await streamHlsSegment(lectureId, relativePath);
      res.setHeader("Content-Type", "video/mp2t");
      res.setHeader("Cache-Control", "private, max-age=3600");
      stream.pipe(res);
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) console.error("[r2-hls]", error);
      res
        .status(status)
        .json({ message: error.message || "Playback failed" });
    }
  },
);

router.post(
  "/playback/grant",
  isAuthenticated,
  grantRateLimit,
  async (req, res) => {
  try {
    const lectureId = req.body?.lectureId;
    if (!lectureId) {
      return res.status(400).json({ message: "lectureId is required" });
    }
    const grant = await issuePlaybackGrant(req.user, lectureId);
    res.json(grant);
  } catch (error) {
    const status = error.status || 500;
    console.error(error);
    res.status(status).json({ message: error.message || "Playback denied" });
  }
  },
);

router.get(
  "/live-sessions/active",
  isAuthenticated,
  async (req, res, next) => {
    req.params.courseId = req.query.courseId;
    if (!req.params.courseId) {
      return res.status(400).json({ message: "courseId is required" });
    }
    return listActiveLiveSessionsForCourse(req, res, next);
  },
);

/** Visible live / saving lectures for the Live tab (students + staff). */
router.get("/live-now", isAuthenticated, async (req, res) => {
  try {
    const where = await listVisibleCoursesWhere(req.user);
    const courses = await Course.findAll({
      where,
      attributes: ["id", "cleanedName", "originalName"],
      include: [
        {
          model: Section,
          as: "sections",
          attributes: ["id", "cleanedName", "order"],
          include: [
            {
              model: Lecture,
              as: "lectures",
              attributes: [
                "id",
                "cleanedName",
                "originalName",
                "mediaStatus",
                "publishStatus",
              ],
              where: {
                mediaStatus: { [Op.in]: ["live", "processing"] },
                publishStatus: "published",
              },
              required: true,
            },
          ],
          required: true,
        },
      ],
      order: [
        [{ model: Section, as: "sections" }, "order", "ASC"],
        [
          { model: Section, as: "sections" },
          { model: Lecture, as: "lectures" },
          "order",
          "ASC",
        ],
      ],
    });

    const lectures = [];
    for (const course of courses) {
      for (const section of course.sections || []) {
        for (const lecture of section.lectures || []) {
          lectures.push({
            courseId: course.id,
            courseTitle: course.cleanedName || course.originalName,
            sectionTitle: section.cleanedName,
            lectureId: lecture.id,
            title: lecture.cleanedName || lecture.originalName,
            mediaStatus: lecture.mediaStatus,
          });
        }
      }
    }
    res.json({ lectures });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not list live lectures" });
  }
});

router.get("/", isAuthenticated, async (req, res) => {
  try {
    const where = await listVisibleCoursesWhere(req.user);
    const course = await Course.findAll({ where });
    res.status(200).json(course);
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal Server Error");
  }
});

router.post("/player", isAuthenticated, async (req, res) => {
  try {
    const { CourseId } = req.body;
    const UserId = req.user.id;
    await assertCanViewCourse(req.user, CourseId);
    const courseData = await Course.findByPk(CourseId, {
      include: [
        {
          model: Section,
          as: "sections",
          attributes: ["id", "cleanedName", "order", "duration"],
          include: {
            model: Lecture,
            as: "lectures",
            attributes: [
              "id",
              "content",
              "type",
              "order",
              "cleanedName",
              "subtitles",
              "duration",
              "publishStatus",
              "mediaStatus",
              "scheduledAt",
            ],
            include: {
              model: LectureProgress,
              as: "lectureprogresses",
              where: { UserId },
              attributes: ["hasCompleted", "progress"],
              required: false,
            },
          },
        },
        {
          model: CourseProgress,
          as: "courseprogresses",
          where: { UserId },
          required: false,
        },
      ],
      order: [
        [{ model: Section, as: "sections" }, "order", "ASC"],
        [
          { model: Section, as: "sections" },
          { model: Lecture, as: "lectures" },
          "order",
          "ASC",
        ],
      ],
      attributes: ["id", "cleanedName", "description"],
    });
    const preferences = {
      deflang: req.user.deflang,
      defvideo: req.user.defvideo,
    };
    res.json([filterCourseSyllabus(courseData, req.user), preferences]);
  } catch (error) {
    const status = error.status || 500;
    console.error(error);
    res.status(status).send(error.message || "Failed to load player");
  }
});
const getCourseData = async (CourseId) => {
  try {
    const [courseone, categories, instructor] = await Promise.all([
      Course.findByPk(CourseId, {
        include: [
          {
            model: Section,
            as: "sections",
            attributes: ["id", "cleanedName", "order", "duration"],
            include: {
              model: Lecture,
              as: "lectures",
              attributes: ["id", "type", "order", "cleanedName", "duration"],
            },
          },
          { model: CourseProgress, as: "courseprogresses" },
          { model: Category, as: "category" },
          { model: Instructor, as: "instructors" },
        ],
        order: [
          [{ model: Section, as: "sections" }, "order", "ASC"],
          [
            { model: Section, as: "sections" },
            { model: Lecture, as: "lectures" },
            "order",
            "ASC",
          ],
        ],
        attributes: ["id", "cleanedName", "description", "photo", "duration"],
      }),
      Category.findAll(),
      Instructor.findAll(),
    ]);

    return {
      course: courseone || {},
      categories: categories || [],
      instructors: instructor || [],
    };
  } catch (error) {
    console.error(error);
    throw new Error("Failed to fetch course data");
  }
};

router.post("/individual", isAuthenticated, async (req, res) => {
  try {
    const { CourseId } = req.body;
    await assertCanViewCourse(req.user, CourseId);

    const courseData = await getCourseData(CourseId);
    if (courseData.course) {
      filterCourseSyllabus(courseData.course, req.user);
    }
    res.json({ ...courseData, role: req.user.role });
  } catch (error) {
    console.error(error);
    res.status(500).send("Failed to fetch course data");
  }
});
router.post("/lectureprogress", isAuthenticated, async (req, res) => {
  const { lectureId, courseId } = req.body;
  const userId = req.user.id;
  try {
    const lectureprogress = await LectureProgress.findOne({
      where: { LectureId: lectureId, CourseId: courseId, UserId: userId },
    });
    res.json(lectureprogress);
  } catch (error) {
    console.error(error);
    res.status(404).send("progress not found");
  }
});
router.get(
  "/stream/:LectureId",
  verifyQueryToken,
  isAuthenticated,
  requireLecturePlayback,
  async (req, res) => {
    const lecture = await findVideoLecture(req.params.LectureId);
    if (!lecture) {
      return res.status(404).send("Video not found");
    }
    if (
      lecture.storageProvider === "stream" ||
      lecture.mediaStatus === "live" ||
      lecture.mediaStatus === "processing"
    ) {
      return res.status(409).json({
        message:
          "This lecture plays via Cloudflare Stream — use POST /api/course/playback/grant",
      });
    }

    streamVideoFile(req, res, lecture.path);
  }
);

router.get(
  "/qualities/:LectureId",
  verifyQueryToken,
  isAuthenticated,
  requireLecturePlayback,
  async (req, res) => {
    try {
      const lecture = await findVideoLecture(req.params.LectureId);
      if (!lecture) {
        return res.status(404).send("Video not found");
      }
      if (
        lecture.storageProvider === "stream" ||
        lecture.mediaStatus === "live" ||
        lecture.mediaStatus === "processing"
      ) {
        return res.status(409).json({
          message:
            "Stream-backed lecture — use POST /api/course/playback/grant for live-hls / stream-vod",
        });
      }

      const quality = await getQualityProfiles(lecture.path);
      if (!quality) {
        return res.status(415).send("Unsupported video format");
      }

      const streaming = await getStreamingAdvice(
        quality.metadata,
        quality.profiles,
      );

      res.setHeader("Cache-Control", "no-store");
      res.json({
        profiles: quality.profiles,
        source: {
          width: quality.metadata.width,
          height: quality.metadata.height,
          fps: quality.metadata.fps,
          duration: quality.metadata.duration,
          codec: quality.metadata.videoCodec,
          bitrate: quality.metadata.videoBitrate,
        },
        streaming,
      });
    } catch (error) {
      console.error("Error resolving video qualities:", error);
      res.status(500).send("Internal server error");
    }
  }
);

const sendHlsFailure = (res, error) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  const status = Number(error?.status) || 500;
  console.error("HLS stream error:", error?.message || error);
  res.status(status).json({
    message: error?.message || "HLS stream error",
    code: error?.code || "HLS_ERROR",
  });
};

const openSessionForLecture = async (req, res) => {
  const lecture = await findVideoLecture(req.params.LectureId);
  if (!lecture) {
    res.status(404).send("Video not found");
    return null;
  }
  if (
    lecture.storageProvider === "stream" ||
    lecture.mediaStatus === "live" ||
    lecture.mediaStatus === "processing"
  ) {
    res.status(409).json({
      message:
        "Stream-backed lecture — use POST /api/course/playback/grant",
    });
    return null;
  }

  const quality = await getQualityProfiles(lecture.path);
  if (!quality) {
    res.status(415).send("Unsupported video format");
    return null;
  }

  const streaming = await getStreamingAdvice(
    quality.metadata,
    quality.profiles,
  );

  const requestedProfile = String(req.query.profile || "auto");
  let profile =
    requestedProfile === "auto"
      ? resolveProfile(quality.profiles, streaming.autoProfileId) ||
        resolveAutoProfile(quality.profiles)
      : resolveProfile(quality.profiles, requestedProfile);

  if (
    requestedProfile === "auto" &&
    streaming.preferDirect &&
    resolveProfile(quality.profiles, "direct")
  ) {
    profile = resolveProfile(quality.profiles, "direct");
  }

  if (!profile) {
    res.status(400).json({ message: "Invalid quality profile" });
    return null;
  }

  if (profile.kind === "direct") {
    streamVideoFile(req, res, lecture.path);
    return null;
  }

  try {
    return await openHlsSession({
      lectureId: lecture.id,
      lecturePath: lecture.path,
      profile,
      metadata: quality.metadata,
      start: req.query.start,
      viewer: req.query.viewer,
    });
  } catch (error) {
    if (
      !res.headersSent &&
      (error.code === "HLS_NO_SPACE" ||
        error.code === "HLS_BUSY" ||
        error.code === "HLS_TIMEOUT" ||
        error.code === "HLS_TRANSCODE_FAILED")
    ) {
      console.warn(
        `[hls] falling back to direct stream for lecture ${lecture.id}:`,
        error.message,
      );
      streamVideoFile(req, res, lecture.path);
      return null;
    }
    throw error;
  }
};

router.get(
  "/hls/session/:sid/playlist.m3u8",
  verifyQueryToken,
  isAuthenticated,
  async (req, res) => {
    const session = getHlsSession(req.params.sid);
    if (!session) {
      return res.status(404).send("HLS session not found");
    }

    try {
      await sendHlsPlaylist(req, res, session, { token: req.query.token });
    } catch (error) {
      sendHlsFailure(res, error);
    }
  }
);

router.get(
  "/hls/session/:sid/:segment",
  verifyQueryToken,
  isAuthenticated,
  async (req, res) => {
    const session = getHlsSession(req.params.sid);
    if (!session) {
      return res.status(404).send("HLS session not found");
    }

    try {
      await sendHlsSegment(req, res, session, req.params.segment);
    } catch (error) {
      sendHlsFailure(res, error);
    }
  }
);

router.get(
  "/hls/:LectureId/playlist.m3u8",
  verifyQueryToken,
  isAuthenticated,
  requireLecturePlayback,
  async (req, res) => {
    try {
      const session = await openSessionForLecture(req, res);
      if (!session) return;
      await sendHlsPlaylist(req, res, session, { token: req.query.token });
    } catch (error) {
      sendHlsFailure(res, error);
    }
  }
);

router.get(
  "/transcode/:LectureId",
  verifyQueryToken,
  isAuthenticated,
  requireLecturePlayback,
  async (req, res) => {
    try {
      const lecture = await findVideoLecture(req.params.LectureId);
      if (!lecture) {
        return res.status(404).send("Video not found");
      }

      const quality = await getQualityProfiles(lecture.path);
      if (!quality) {
        return res.status(415).send("Unsupported video format");
      }

      const requestedProfile = String(req.query.profile || "auto");
      const profile =
        requestedProfile === "auto"
          ? resolveAutoProfile(quality.profiles)
          : resolveProfile(quality.profiles, requestedProfile);

      if (!profile) {
        return res.status(400).json({ message: "Invalid quality profile" });
      }

      if (profile.kind === "direct") {
        return streamVideoFile(req, res, lecture.path);
      }

      const encoder = await getVideoEncoder();
      const { child, seek } = spawnTranscode({
        input: lecture.path,
        profile,
        metadata: quality.metadata,
        encoder,
        start: req.query.start,
      });

      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Cache-Control": "no-store",
        "Accept-Ranges": "none",
        "X-Stream-Start": seek.toFixed(3),
        "X-Stream-Profile": profile.id,
        "X-Video-Duration": String(quality.metadata.duration || 0),
        "X-Video-Height": String(profile.height),
      });

      const stopTranscode = () => {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      };

      req.on("close", stopTranscode);
      res.on("close", stopTranscode);
      child.stdout.on("error", (error) => {
        if (error.code !== "EPIPE") {
          console.error("Transcode stream error:", error);
        }
      });
      child.on("error", () => res.end());

      child.stdout.pipe(res);
    } catch (error) {
      console.error("Error transcoding video:", error);
      if (!res.headersSent) {
        res.status(500).send("Internal server error");
      } else {
        res.end();
      }
    }
  }
);

router.get(
  "/download/:LectureId",
  verifyQueryToken,
  isAuthenticated,
  requireLecturePlayback,
  async (req, res) => {
    try {
      const { LectureId } = req.params;
      const lecture = await Lecture.findByPk(LectureId);

      if (!lecture || !lecture.path) {
        return res.status(404).send("File not found");
      }
      const filePath = lecture.path;

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File not found");
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const fileName = path.basename(filePath);
      const fileExtension = path.extname(filePath).toLowerCase();

      res.setHeader("Content-Length", fileSize);

      if (fileExtension === ".pdf") {
        res.setHeader("Content-Type", "application/pdf");
      } else {
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${fileName}"`
        );
      }

      const fileStream = fs.createReadStream(filePath);
      fileStream.pipe(res);

      fileStream.on("error", (error) => {
        console.error("Error streaming file:", error);
        res.status(500).end();
      });
    } catch (error) {
      console.error("Error downloading file:", error);
      res.status(500).send("Internal server error");
    }
  }
);
router.get(
  "/content/:contentId",
  verifyQueryToken,
  isAuthenticated,
  async (req, res) => {
    try {
      const { contentId } = req.params;
      const content = await PathFile.findByPk(contentId);

      if (!content || !content.path) {
        return res.status(404).send("File not found");
      }
      const filePath = content.path;

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("File not found");
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const fileName = path.basename(filePath);

      res.setHeader("Content-Length", fileSize);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileName}"`
      );

      const fileStream = fs.createReadStream(filePath);
      fileStream.pipe(res);

      fileStream.on("error", (error) => {
        console.error("Error streaming file:", error);
        res.status(500).end();
      });
    } catch (error) {
      console.error("Error downloading file:", error);
      res.status(500).send("Internal server error");
    }
  }
);
router.get("/subtitle/:subtitleId", async (req, res) => {
  try {
    const { subtitleId } = req.params;
    const subtitle = await PathFile.findByPk(subtitleId);

    if (!subtitle || !subtitle.path) {
      return res.status(404).send("File not found");
    }
    const filePath = subtitle.path;

    if (!fs.existsSync(filePath)) {
      return res.status(404).send("File not found");
    }

    const fileExtension = path.extname(filePath).toLowerCase();
    const offset = Math.max(0, parseFloat(req.query.start) || 0);

    res.setHeader("Content-Type", "text/vtt");
    if (fileExtension === ".srt") {
      const srtContent = await fsp.readFile(filePath, "utf8");
      const webVTTContent = convertSRTToWebVTT(srtContent);
      res.send(shiftWebVTT(webVTTContent, offset));
    } else {
      const vttContent = await fsp.readFile(filePath, "utf8");
      res.send(shiftWebVTT(vttContent, offset));
    }
  } catch (error) {
    console.error("Error downloading file:", error);
    res.status(500).send("Internal server error");
  }
});
router.post(
  "/progress/lecturetogglecomplete",
  isAuthenticated,
  async (req, res) => {
    const { LectureId, CourseId } = req.body;
    try {
      await TrackingSystem.toggleLectureComplete(
        req.user.id,
        LectureId,
        CourseId
      );
      res.status(201).send("Lecture Progress Updated");
    } catch (error) {
      console.error(error);
      res.status(500);
    }
  }
);
router.post(
  "/progress/lecturetogglenotcomplete",
  isAuthenticated,
  async (req, res) => {
    const { LectureId, CourseId } = req.body;
    try {
      await TrackingSystem.toggleLectureNotComplete(
        req.user.id,
        LectureId,
        CourseId
      );
      res.status(201).send("Lecture Progress Updated");
    } catch (error) {
      console.error(error);
      res.status(500);
    }
  }
);
router.post("/progress/courseprogress", isAuthenticated, async (req, res) => {
  const { CourseId, progress, hasCompleted } = req.body;
  try {
    await TrackingSystem.updateCourseProgress(
      req.user.id,
      CourseId,
      progress,
      hasCompleted
    );
    res.status(201).send("Course Progress Updated");
  } catch (error) {
    console.error(error);
    res.status(500);
  }
});
router.post("/pin", isAuthenticated, async (req, res) => {
  const { courseId } = req.body;
  const userId = req.user.id;
  try {
    await User.update({ featuredCourse: courseId }, { where: { id: userId } });
    res.status(200).send("course added to featured course");
  } catch (error) {
    console.error(error);
    res.status(500).send("internal server error");
  }
});
router.post(
  "/progress/watchtime",
  isAuthenticated,
  progressRateLimit,
  async (req, res) => {
  const { seconds, lectureId, courseId, progress } = req.body;
  const userId = req.user.id;
  try {
    await TrackingSystem.updateWatchTime(
      userId,
      seconds,
      lectureId,
      progress,
      courseId
    );
    res.status(201).send("Lecture Progress Updated");
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: error.message || "Failed to update progress" });
  }
  },
);
router.post("/subtitle/preference", isAuthenticated, async (req, res) => {
  const userId = req.user.id;
  const { language } = req.body;
  try {
    const user = await User.findByPk(userId);
    await user.update({ deflang: language });
    res.status(204).send("Subtitle preference updated successfully");
  } catch (error) {
    console.error(error);
    res.status(500).send("internal server error");
  }
});

router.post("/video/preference", isAuthenticated, async (req, res) => {
  const userId = req.user.id;
  const { quality } = req.body;

  if (typeof quality !== "string" || !videoQualityPattern.test(quality)) {
    return res.status(400).send("Invalid video quality preference");
  }

  try {
    const user = await User.findByPk(userId);
    await user.update({ defvideo: quality });
    res.status(204).send("Video quality preference updated successfully");
  } catch (error) {
    console.error(error);
    res.status(500).send("internal server error");
  }
});

router.post("/tagsandbookmark", isAuthenticated, async (req, res) => {
  const UserId = req.user.id;
  const { lectureId, name, type, courseId, courseName } = req.body;

  try {
    await TagsAndBookmark.create({
      UserId,
      lectureId,
      name,
      type,
      courseId,
      courseName,
    });
    res.status(201).send("created successfully");
  } catch (error) {
    console.error(error);
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        success: false,
        message: `This lecture already has a "${req.body.type}" tag`,
      });
    }
    res.status(500).send("internal server error");
  }
});
export default router;
