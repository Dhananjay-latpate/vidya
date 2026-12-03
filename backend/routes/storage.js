import { Router } from "express";
import { isAdmin } from "../middleware/owner.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import { putObject, headObject } from "../utils/objectStorage.js";
import { databaseDialect } from "../config/database.js";
import { isInlineMediaWorkerEnabled } from "../services/mediaWorkerLoop.js";

const router = Router();

const probeCdnBase = async (baseUrl) => {
  if (!baseUrl) return { configured: false, reachable: null };
  try {
    const target = `${baseUrl.replace(/\/$/, "")}/`;
    const response = await fetch(target, { method: "HEAD", redirect: "follow" });
    return {
      configured: true,
      reachable: response.ok || response.status === 403 || response.status === 404,
      status: response.status,
    };
  } catch (error) {
    return { configured: true, reachable: false, error: error.message };
  }
};

router.get("/health", isAdmin, async (_req, res) => {
  const config = storageConfig();
  const cdn = await probeCdnBase(config.publicBaseUrl);

  const inlineWorker = isInlineMediaWorkerEnabled();
  const body = {
    database: { dialect: databaseDialect(), ok: true },
    cdn,
    mediaWorker: {
      mode: inlineWorker ? "inline" : "dedicated-or-disabled",
      inlineEnabled: inlineWorker,
    },
  };

  if (!isObjectStorageEnabled()) {
    return res.status(503).json({
      ...body,
      ok: false,
      message: "Object storage env not configured",
    });
  }

  const probeKey = ".vidya-storage-probe";

  try {
    await putObject(probeKey, "ok", "text/plain");
    await headObject(probeKey);
    res.json({
      ...body,
      ok: true,
      bucket: config.bucket,
      endpointHost: new URL(config.endpoint).host,
      playbackMode: config.publicBaseUrl ? "hls-cdn when ready" : "hls-api",
    });
  } catch (error) {
    console.error("[storage] health check failed:", error.message);
    res.status(502).json({
      ...body,
      ok: false,
      message: "R2/S3 credentials or bucket unreachable",
    });
  }
});

export default router;