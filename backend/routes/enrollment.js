import { Router } from "express";
import { isAuthenticated, isAdmin } from "../middleware/owner.js";
import {
  listMyEnrollments,
  enrollUser,
  revokeEnrollment,
} from "../controllers/enrollmentController.js";

const router = Router();

router.get("/me", isAuthenticated, listMyEnrollments);
router.post("/", isAdmin, enrollUser);
router.post("/revoke", isAdmin, revokeEnrollment);

export default router;