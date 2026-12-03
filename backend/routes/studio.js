import { Router } from "express";
import { isAuthenticated, isStaff } from "../middleware/owner.js";
import { uploadVideo } from "../utils/videoStorage.js";
import {
  listStudioCourses,
  createStudioCourse,
  addStudioSection,
  prepareLectureUpload,
  finalizeLectureUpload,
} from "../controllers/studioController.js";
import { patchStudioLecture } from "../controllers/studioLectureController.js";

const router = Router();

router.use(isAuthenticated, isStaff);

router.get("/courses", listStudioCourses);
router.post("/courses", createStudioCourse);
router.post("/courses/:courseId/sections", addStudioSection);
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

router.patch("/lectures/:lectureId", patchStudioLecture);

export default router;