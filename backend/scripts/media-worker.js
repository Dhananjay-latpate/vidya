import { processPendingMediaJobs } from "../services/mediaPipeline.js";
import sequelize, { databaseDialect } from "../config/database.js";
import { ensurePlatformSchema } from "../utils/platformSchema.js";
import { isObjectStorageEnabled } from "../config/features.js";

const intervalMs = Number(process.env.MEDIA_WORKER_INTERVAL_MS || 15_000);
const batchSize = Number(process.env.MEDIA_WORKER_BATCH_SIZE || 1);

if (!isObjectStorageEnabled()) {
  console.error("[media-worker] object storage is not configured — exit");
  process.exit(1);
}

if (databaseDialect() === "sqlite") {
  console.warn(
    "[media-worker] SQLite detected. A dedicated worker must share the same DB as the API — use PostgreSQL (DATABASE_URL on both services) or keep MEDIA_WORKER_INLINE=true on the web service.",
  );
}

let running = false;

const tick = async () => {
  if (running) return;
  running = true;
  try {
    const result = await processPendingMediaJobs(batchSize);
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

await sequelize.sync();
await ensurePlatformSchema(sequelize);
console.log(
  `[media-worker] started (db=${databaseDialect()}, interval=${intervalMs}ms, batch=${batchSize})`,
);

await tick();
setInterval(tick, intervalMs);