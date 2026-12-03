import { Router } from "express";
import { isAdmin } from "../middleware/owner.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { putObject, headObject } from "../utils/objectStorage.js";

const router = Router();

router.get("/health", isAdmin, async (_req, res) => {
  if (!isObjectStorageEnabled()) {
    return res.status(503).json({
      ok: false,
      message: "Object storage env not configured",
    });
  }

  const config = storageConfig();
  const probeKey = ".vidya-storage-probe";

  try {
    await putObject(probeKey, "ok", "text/plain");
    await headObject(probeKey);
    res.json({
      ok: true,
      bucket: config.bucket,
      endpointHost: new URL(config.endpoint).host,
    });
  } catch (error) {
    console.error("[storage] health check failed:", error.message);
    res.status(502).json({
      ok: false,
      message: "R2/S3 credentials or bucket unreachable",
    });
  }
});

export default router;