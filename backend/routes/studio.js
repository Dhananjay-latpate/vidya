import { Router } from "express";
import { isAuthenticated, isStaff } from "../middleware/owner.js";
import { uploadVideo } from "../utils/videoStorage.js";
import {
  listStudioCourses,
  createStudioCourse,
  addStudioSection,
  prepareLectureUpload,
  finalizeLectureUpload,
  getStudioStreamStatus,
} from "../controllers/studioController.js";
import {
  patchStudioLecture,
  getStudioLectureStatus,
} from "../controllers/studioLectureController.js";
import {
  initStudioDirectUpload,
  completeStudioDirectUpload,
  cancelStudioDirectUpload,
} from "../services/studioDirectUpload.js";
import {
  migrateStudioLecture,
  migrateStudioCourseLegacy,
} from "../services/studioLegacyMigrate.js";
import {
  deleteStudioCourse,
  deleteStudioLecture,
} from "../services/studioContentDelete.js";
import {
  createLiveSession,
  getLiveBroadcastCredentials,
  endLiveSession,
  cancelLiveSession,
  simulateMockGoLive,
  listActiveLiveSessionsForStaff,
} from "../services/liveSessionService.js";

const router = Router();

router.use(isAuthenticated, isStaff);

router.get("/courses", listStudioCourses);
router.get("/stream-status", getStudioStreamStatus);
router.post("/courses", createStudioCourse);
router.post("/courses/:courseId/sections", addStudioSection);
router.post("/courses/:courseId/live-sessions", createLiveSession);
router.get("/live-sessions/active", listActiveLiveSessionsForStaff);
router.get("/live-sessions/:id/broadcast", getLiveBroadcastCredentials);
router.post("/live-sessions/:id/end", endLiveSession);
router.post("/live-sessions/:id/cancel", cancelLiveSession);
router.post("/live-sessions/:id/simulate-live", simulateMockGoLive);
router.post(
  "/courses/:courseId/lectures/upload/init",
  initStudioDirectUpload,
);
router.post(
  "/courses/:courseId/lectures/upload/complete",
  completeStudioDirectUpload,
);

router.post(
  "/courses/:courseId/lectures",
  prepareLectureUpload,
  (req, res, next) => {
    uploadVideo.single("file")(req, res, (err) => {
      if (err) {
        return res
          .status(400)
          .json({ message: err.message || "Invalid upload" });
      }
      next();
    });
  },
  finalizeLectureUpload,
);

router.get("/lectures/:lectureId/status", getStudioLectureStatus);
router.post("/lectures/:lectureId/cancel-upload", cancelStudioDirectUpload);
router.delete("/lectures/:lectureId", deleteStudioLecture);
router.patch("/lectures/:lectureId", patchStudioLecture);
router.post("/lectures/:lectureId/migrate", migrateStudioLecture);
router.post("/courses/:courseId/migrate", migrateStudioCourseLegacy);
router.delete("/courses/:courseId", deleteStudioCourse);

export default router;