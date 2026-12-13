/**
 * Standalone teacher-portal process:
 * - Serves the PIN upload SPA
 * - Hosts /api/upload-gate against shared Postgres + Cloudflare R2
 * Video bytes never pass through this process — browsers PUT to R2 via
 * presigned multipart URLs.
 */
import express from "express";
import path from "path";
import { promises as fsp } from "fs";
import { fileURLToPath } from "url";
import cors from "cors";
import sequelize, { databaseDialect } from "../config/database.js";
import "../models/index.js";
import { ensurePlatformSchema } from "../utils/platformSchema.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { storageConfig } from "../config/storage.js";
import uploadGateRoutes from "../routes/uploadGate.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "../../teacher-portal/dist");
const port = Number(process.env.PORT || 4173);

const dataPath = process.env.VIDYA_DATA_PATH || "/tmp/vidya-portal-data";
await fsp.mkdir(dataPath, { recursive: true });
process.env.VIDYA_DATA_PATH = dataPath;

await sequelize.sync({ logging: false });
await ensurePlatformSchema(sequelize);
console.log(`[teacher-portal] database ready (${databaseDialect()})`);

if (!isObjectStorageEnabled()) {
  console.warn(
    "[teacher-portal] STORAGE_*/R2_* not configured — uploads will fail until set",
  );
} else {
  const cfg = storageConfig();
  console.log(
    `[teacher-portal] R2 direct upload enabled → bucket ${cfg.bucket}`,
  );
}

const app = express();
app.use(
  cors({
    origin: true,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "X-Upload-Session",
    ],
  }),
);
app.use(express.json({ limit: "2mb" }));

app.get("/healthz", (_req, res) => {
  res.json({
    ok: true,
    storage: isObjectStorageEnabled(),
    dialect: databaseDialect(),
  });
});

app.use("/api/upload-gate", uploadGateRoutes);

app.use(express.static(distDir, { maxAge: "1h", index: false }));
app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`[teacher-portal] listening on :${port} (SPA + R2 upload-gate)`);
});
