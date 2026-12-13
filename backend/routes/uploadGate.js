import { Router } from "express";
import {
  getUploadGateMeta,
  unlockUploadGate,
  getUploadGateTarget,
} from "../controllers/uploadLinkController.js";
import { requireUploadLinkSession } from "../middleware/uploadLinkSession.js";
import {
  initGateDirectUpload,
  completeGateDirectUpload,
  cancelGateDirectUpload,
  getGateLectureStatus,
} from "../services/studioDirectUpload.js";

const router = Router();

/** Public — no login. Meta never exposes the PIN. */
router.get("/:token", getUploadGateMeta);
router.post("/:token/unlock", unlockUploadGate);

/** After PIN unlock — Bearer upload session JWT. */
router.get(
  "/:token/target",
  requireUploadLinkSession,
  getUploadGateTarget,
);
router.post(
  "/:token/lectures/upload/init",
  requireUploadLinkSession,
  initGateDirectUpload,
);
router.post(
  "/:token/lectures/upload/complete",
  requireUploadLinkSession,
  completeGateDirectUpload,
);
router.post(
  "/:token/lectures/:lectureId/cancel-upload",
  requireUploadLinkSession,
  cancelGateDirectUpload,
);
router.get(
  "/:token/lectures/:lectureId/status",
  requireUploadLinkSession,
  getGateLectureStatus,
);

export default router;
