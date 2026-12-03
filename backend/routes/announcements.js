import { Router } from "express";
import { isAuthenticated, isStaff } from "../middleware/owner.js";
import {
  feedAnnouncements,
  createCourseAnnouncement,
  listCourseAnnouncements,
} from "../controllers/announcementController.js";

const router = Router();

router.get("/", isAuthenticated, feedAnnouncements);
router.get("/course/:courseId", isAuthenticated, listCourseAnnouncements);
router.post(
  "/course/:courseId",
  isAuthenticated,
  isStaff,
  createCourseAnnouncement,
);

export default router;