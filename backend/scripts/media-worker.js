import http from "http";
import { processPendingMediaJobs } from "../services/mediaPipeline.js";
import sequelize, { databaseDialect } from "../config/database.js";
import { ensurePlatformSchema } from "../utils/platformSchema.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { PORT } from "../config/path.js";

const intervalMs = Number(process.env.MEDIA_WORKER_INTERVAL_MS || 15_000);
const batchSize = Number(process.env.MEDIA_WORKER_BATCH_SIZE || 1);

if (!isObjectStorageEnabled()) {
  console.error("[media-worker] object storage is not configured — exit");
  process.exit(1);
}

if (databaseDialect() === "sqlite") {
  console.error(
    "[media-worker] SQLite cannot be shared across Railway services. Add DATABASE_URL (Postgres) on API and worker, or keep MEDIA_WORKER_INLINE=true on the web service only.",
  );
  process.exit(1);
}

let running = false;
let lastTickAt = Date.now();

const tick = async () => {
  if (running) return;
  running = true;
  try {
    const result = await processPendingMediaJobs(batchSize);
    lastTickAt = Date.now();
    if (result.processed > 0) {
      console.log(`[media-worker] processed ${result.processed} lecture(s)`);
    } else if (result.queued > 0) {
      console.log(`[media-worker] ${result.queued} job(s) queued`);
    }
  } catch (error) {
    console.error("[media-worker] tick failed:", error);
  } finally {
    running = false;
  }
};

const shutdown = async (signal) => {
  console.log(`[media-worker] received ${signal}, exiting`);
  await sequelize.close();
  process.exit(0);
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

const startHealthServer = () => {
  const server = http.createServer((req, res) => {
    const pathOnly = (req.url || "/").split("?")[0];
    if (pathOnly !== "/" && pathOnly !== "/health") {
      res.writeHead(404).end();
      return;
    }
    const staleThreshold = intervalMs * 4;
    const stale = Date.now() - lastTickAt > staleThreshold;
    res.writeHead(stale ? 503 : 200, { "Content-Type": "text/plain" });
    res.end(stale ? "poll stale" : "ok");
  });
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[media-worker] health on port ${PORT} (/ and /health)`);
  });
  return server;
};

await sequelize.sync();
await ensurePlatformSchema(sequelize);
console.log(
  `[media-worker] dedicated worker started (db=${databaseDialect()}, interval=${intervalMs}ms, batch=${batchSize})`,
);

startHealthServer();
await tick();
setInterval(tick, intervalMs);