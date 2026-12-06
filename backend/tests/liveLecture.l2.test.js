import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

test("disconnect grace reconnects without finalize; Path B archive skips without R2", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vidya-live-l2-"));
  const previous = {
    FEATURE_LIVE_LECTURE: process.env.FEATURE_LIVE_LECTURE,
    STREAM_DEV_MOCK: process.env.STREAM_DEV_MOCK,
    STREAM_TIMEOUT_SECONDS: process.env.STREAM_TIMEOUT_SECONDS,
    STREAM_ARCHIVE_TO_R2: process.env.STREAM_ARCHIVE_TO_R2,
    VIDYA_DATA_PATH: process.env.VIDYA_DATA_PATH,
    MEDIA_LIBRARY_PATH: process.env.MEDIA_LIBRARY_PATH,
    MEDIA_WORKER_INLINE: process.env.MEDIA_WORKER_INLINE,
  };

  process.env.FEATURE_LIVE_LECTURE = "true";
  process.env.STREAM_DEV_MOCK = "true";
  process.env.STREAM_TIMEOUT_SECONDS = "1";
  process.env.STREAM_ARCHIVE_TO_R2 = "true";
  process.env.VIDYA_DATA_PATH = dataDir;
  process.env.MEDIA_LIBRARY_PATH = path.join(dataDir, "media");
  process.env.MEDIA_WORKER_INLINE = "false";
  fs.mkdirSync(process.env.MEDIA_LIBRARY_PATH, { recursive: true });

  try {
    const {
      User,
      Course,
      Section,
      Lecture,
      LiveSession,
      CourseFolder,
    } = await import("../models/index.js");
    const sequelize = (await import("../config/database.js")).default;
    const { ensurePlatformSchema } = await import("../utils/platformSchema.js");
    await sequelize.sync({ force: true, logging: false });
    await ensurePlatformSchema(sequelize);

    const { registerStudioLectureSlot } = await import(
      "../services/studioLectureSlot.js"
    );
    const { createLiveInput, disableLiveInput, __resetStreamMockStore } =
      await import("../services/cloudflareStream.js");
    const {
      finalizeLiveSessionRecording,
      markLiveSessionConnected,
      markLiveSessionDisconnected,
      clearDisconnectGrace,
    } = await import("../services/liveSessionFinalize.js");
    const { archiveLiveLectureToR2 } = await import(
      "../services/liveSessionArchive.js"
    );
    const { issuePlaybackGrant } = await import("../services/playbackGrant.js");
    const { syncCourseDirectory, normalizePath } = await import(
      "../controllers/courseController.js"
    );

    __resetStreamMockStore();

    const mediaRoot = normalizePath(process.env.MEDIA_LIBRARY_PATH);
    const folder = await CourseFolder.create({
      directory: mediaRoot,
      lastModified: new Date(),
      lastChecked: new Date(),
    });

    const coursePath = path.join(mediaRoot, "01 L2 Course");
    const sectionPath = path.join(coursePath, "01 Week 1");
    fs.mkdirSync(sectionPath, { recursive: true });
    await syncCourseDirectory(coursePath, folder.id);

    const course = await Course.findOne({ where: { directory: coursePath } });
    const section = await Section.findOne({ where: { CourseId: course.id } });

    const salt = crypto.randomBytes(16).toString("hex");
    const password = crypto
      .pbkdf2Sync("pass", salt, 1000, 64, "sha512")
      .toString("hex");
    const teacher = await User.create({
      username: `l2_${crypto.randomBytes(3).toString("hex")}`,
      password,
      salt,
      role: "admin",
    });
    await course.update({ ownerUserId: teacher.id });

    const slot = await registerStudioLectureSlot({
      courseId: course.id,
      sectionId: section.id,
      title: "Reconnect Drill",
      originalFilename: "live.mp4",
      user: teacher,
    });

    const input = await createLiveInput({
      vidyaLectureId: slot.lecture.id,
      courseId: course.id,
      title: slot.lectureTitle,
    });

    const session = await LiveSession.create({
      title: slot.lectureTitle,
      status: "waiting",
      streamLiveInputId: input.uid,
      playbackProvider: "stream",
      hostUserId: teacher.id,
      CourseId: course.id,
      SectionId: section.id,
      LectureId: slot.lecture.id,
    });

    await slot.lecture.update({
      mediaStatus: "live",
      publishStatus: "published",
      storageProvider: "stream",
      qualityMetadata: {
        live: true,
        liveSessionId: session.id,
        streamLiveInputId: input.uid,
      },
    });

    await markLiveSessionConnected(input.uid);
    await markLiveSessionDisconnected(input.uid);
    let row = await LiveSession.findByPk(session.id);
    assert.equal(row.status, "ending");

    const endingGrant = await issuePlaybackGrant(teacher, slot.lecture.id);
    assert.equal(endingGrant.mode, "live-hls");

    await markLiveSessionConnected(input.uid);
    row = await LiveSession.findByPk(session.id);
    assert.equal(row.status, "live");

    clearDisconnectGrace(input.uid);
    await disableLiveInput(input.uid);
    const finalized = await finalizeLiveSessionRecording(session.id, {
      attempts: 3,
      delayMs: 10,
    });
    assert.equal(finalized.ok, true);
    assert.ok(finalized.duration >= 0);

    const lecture = await Lecture.findByPk(slot.lecture.id);
    assert.equal(lecture.mediaStatus, "ready");
    assert.equal(lecture.duration, 120);

    const archive = await archiveLiveLectureToR2(
      lecture.id,
      finalized.streamVideoId,
    );
    assert.equal(archive.ok, true);
    assert.equal(archive.skipped, true);
    assert.equal(archive.reason, "mock_without_r2");

    const vodGrant = await issuePlaybackGrant(teacher, lecture.id);
    assert.equal(vodGrant.mode, "stream-vod");
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
