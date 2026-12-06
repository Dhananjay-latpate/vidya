import path from "path";
import fs, { promises as fsp } from "fs";
import { Course, CourseFolder, Lecture, Section } from "../models/index.js";
import { MEDIA_LIBRARY_PATH } from "../config/path.js";
import {
  normalizePath,
  syncCourseDirectory,
} from "./courseController.js";
import { optimizeVideoForStreaming } from "../utils/streamPrepare.js";
import { markLecturePendingUpload } from "../services/mediaPipeline.js";
import {
  isLiveArchiveToR2Enabled,
  isLiveLectureEnabled,
} from "../config/features.js";
import {
  ensureStreamWebhook,
  isStreamConfigured,
  isStreamDevMock,
  probeStreamApi,
} from "../services/cloudflareStream.js";
import { ensureCourseFilesystem } from "../services/studioLectureSlot.js";

const pad2 = (n) => String(n).padStart(2, "0");

const sanitizeLabel = (name) =>
  String(name || "Untitled")
    .replace(/[/\\<>:"|?*]/g, "")
    .trim()
    .slice(0, 120) || "Untitled";

const nextNumericPrefix = async (directory) => {
  await fsp.mkdir(directory, { recursive: true });
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  let max = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const match = entry.name.match(/^(\d+)/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return max + 1;
};

const nextLectureNumber = async (sectionPath) => {
  const entries = await fsp.readdir(sectionPath, { withFileTypes: true });
  let max = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const match = entry.name.match(/^(\d+)/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return max + 1;
};

const ensureStudioCourseFolder = async () => {
  const directory = normalizePath(MEDIA_LIBRARY_PATH);
  await fsp.mkdir(directory, { recursive: true });
  let folder = await CourseFolder.findOne({ where: { directory } });
  if (!folder) {
    const stats = await fs.promises.stat(directory);
    folder = await CourseFolder.create({
      directory,
      lastModified: stats.mtime,
      lastChecked: new Date(),
    });
  }
  return folder;
};

const listStudioCourses = async (_req, res) => {
  try {
    const folder = await ensureStudioCourseFolder();
    const courses = await Course.findAll({
      where: { CourseFolderId: folder.id },
      include: [
        {
          model: Section,
          as: "sections",
          attributes: ["id", "originalName", "cleanedName", "order"],
          include: [
            {
              model: Lecture,
              as: "lectures",
              attributes: [
                "id",
                "cleanedName",
                "mediaStatus",
                "publishStatus",
                "processingError",
                "duration",
                "hlsManifestKey",
                "objectKey",
                "storageProvider",
                "qualityMetadata",
              ],
            },
          ],
        },
      ],
      order: [
        ["cleanedName", "ASC"],
        [{ model: Section, as: "sections" }, "order", "ASC"],
      ],
    });
    res.json({
      courses,
      mediaRoot: folder.directory,
      features: {
        liveLecture: isLiveLectureEnabled(),
        streamDevMock: isStreamDevMock(),
        streamArchiveToR2: isLiveArchiveToR2Enabled(),
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to list courses" });
  }
};

const createStudioCourse = async (req, res) => {
  const title = sanitizeLabel(req.body?.title);
  const sectionTitle = sanitizeLabel(
    req.body?.sectionTitle || "Introduction",
  );

  try {
    const folder = await ensureStudioCourseFolder();
    const courseNum = await nextNumericPrefix(MEDIA_LIBRARY_PATH);
    const courseDirName = `${pad2(courseNum)} ${title}`;
    const coursePath = path.join(MEDIA_LIBRARY_PATH, courseDirName);
    const sectionDirName = `${pad2(1)} ${sectionTitle}`;
    const sectionPath = path.join(coursePath, sectionDirName);

    await fsp.mkdir(sectionPath, { recursive: true });

    const synced = await syncCourseDirectory(
      normalizePath(coursePath),
      folder.id,
    );

    if (synced?.id) {
      await Course.update(
        { ownerUserId: req.user.id },
        { where: { id: synced.id } },
      );
    }

    res.status(201).json({
      message: "Course created",
      course: synced,
      directory: coursePath,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to create course" });
  }
};

const addStudioSection = async (req, res) => {
  const { courseId } = req.params;
  const sectionTitle = sanitizeLabel(req.body?.title || "New section");

  try {
    let course = await Course.findByPk(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }
    course = await ensureCourseFilesystem(course);

    const sectionNum = await nextNumericPrefix(course.directory);
    const sectionDirName = `${pad2(sectionNum)} ${sectionTitle}`;
    const sectionPath = path.join(course.directory, sectionDirName);
    await fsp.mkdir(sectionPath, { recursive: true });

    const folder = await ensureStudioCourseFolder();
    const synced = await syncCourseDirectory(course.directory, folder.id);

    res.status(201).json({
      message: "Section added",
      course: synced,
      sectionPath,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to add section" });
  }
};

const prepareLectureUpload = async (req, res, next) => {
  try {
    const { courseId } = req.params;
    const sectionId = req.body?.sectionId;
    const lectureTitle = sanitizeLabel(req.body?.title || "Lecture");

    let course = await Course.findByPk(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }
    course = await ensureCourseFilesystem(course);

    let section = sectionId
      ? await Section.findOne({ where: { id: sectionId, CourseId: course.id } })
      : await Section.findOne({
          where: { CourseId: course.id },
          order: [["order", "ASC"]],
        });

    if (!section) {
      return res
        .status(400)
        .json({ message: "Add at least one section before uploading lectures" });
    }

    const sectionPath = path.join(course.directory, section.originalName);
    if (!fs.existsSync(sectionPath)) {
      await fsp.mkdir(sectionPath, { recursive: true });
    }

    const lectureNum = await nextLectureNumber(sectionPath);
    const originalName = String(req.body?.originalFilename || "").toLowerCase();
    const extMatch = originalName.match(/\.(mp4|mkv|avi|mov|webm)$/);
    const safeExt = extMatch ? `.${extMatch[1]}` : ".mp4";

    req.lectureUploadDir = sectionPath;
    req.lectureUploadFilename = `${pad2(lectureNum)} ${lectureTitle}${safeExt}`;
    req.studioCourse = course;
    req.studioSection = section;
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to prepare upload" });
  }
};

const finalizeLectureUpload = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "Video file is required" });
    }

    const folder = await ensureStudioCourseFolder();
    const synced = await syncCourseDirectory(
      req.studioCourse.directory,
      folder.id,
    );

    const savedPath = path.join(req.lectureUploadDir, req.file.filename);
    let lecture = await Lecture.findOne({ where: { path: savedPath } });
    await markLecturePendingUpload(savedPath);
    if (lecture) {
      await lecture.reload();
    } else {
      const syncedLecture = synced?.sections
        ?.flatMap((section) => section.lectures || [])
        .find((row) => row.path === savedPath);
      if (syncedLecture?.id) {
        lecture = await Lecture.findByPk(syncedLecture.id);
      }
    }
    setImmediate(() => {
      optimizeVideoForStreaming(savedPath)
        .then(() =>
          syncCourseDirectory(req.studioCourse.directory, folder.id),
        )
        .catch((err) => console.error("[studio] stream prepare failed:", err));
    });

    res.status(201).json({
      message: "Lecture uploaded",
      file: req.file.filename,
      course: synced,
      lectureId: lecture?.id || null,
      mediaStatus: lecture?.mediaStatus || "ready",
      processing:
        lecture?.mediaStatus === "pending" || lecture?.mediaStatus === "processing"
          ? "Upload complete. Encoding for mobile and cloud delivery has started — check Upload progress."
          : "Video is being prepared for mobile streaming (faststart / H.264). Playback may improve in a minute.",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to save lecture" });
  }
};

const getStudioStreamStatus = async (req, res) => {
  try {
    const streamDevMock = isStreamDevMock();
    const streamConfigured = isStreamConfigured();
    let streamMode = "unconfigured";
    if (streamDevMock) streamMode = "mock";
    else if (streamConfigured) streamMode = "live";

    const probe = await probeStreamApi();
    const publicBase =
      process.env.STREAM_WEBHOOK_PUBLIC_URL ||
      process.env.RAILWAY_SERVICE_ACADEMY_UI_PREVIEW_URL ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      "";
    const normalizedBase = String(publicBase)
      .trim()
      .replace(/\/$/, "");
    const webhookUrl = normalizedBase
      ? normalizedBase.startsWith("http")
        ? `${normalizedBase}/api/webhooks/cloudflare-stream`
        : `https://${normalizedBase}/api/webhooks/cloudflare-stream`
      : null;

    let webhook = { ok: false, skipped: true, message: "Webhook URL not set" };
    if (webhookUrl && !streamDevMock && probe.ok) {
      webhook = await ensureStreamWebhook(webhookUrl);
    } else if (streamDevMock) {
      webhook = {
        ok: true,
        skipped: true,
        mode: "mock",
        message: "Webhook registration skipped in mock mode",
      };
    }

    res.json({
      features: {
        liveLecture: isLiveLectureEnabled(),
        streamDevMock,
        streamConfigured,
        streamMode,
        streamArchiveToR2: isLiveArchiveToR2Enabled(),
      },
      probe,
      webhookPath: "/api/webhooks/cloudflare-stream",
      webhookUrl,
      webhook,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not load stream status" });
  }
};

export {
  listStudioCourses,
  createStudioCourse,
  addStudioSection,
  prepareLectureUpload,
  finalizeLectureUpload,
  getStudioStreamStatus,
};