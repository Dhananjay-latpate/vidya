import { processPendingMediaJobs } from "../services/mediaPipeline.js";
import sequelize, { databaseDialect } from "../config/database.js";
import { ensurePlatformSchema } from "../utils/platformSchema.js";
import { isObjectStorageEnabled } from "../config/features.js";
import { shutdownBurstWorkerHost } from "../services/runpodWorkerShutdown.js";
import { Lecture } from "../models/index.js";

const intervalMs = Number(process.env.MEDIA_WORKER_INTERVAL_MS || 15_000);
const batchSize = Number(process.env.MEDIA_WORKER_BATCH_SIZE || 1);
const burstMode =
  String(process.env.MEDIA_WORKER_BURST || "").toLowerCase() === "true";

if (!isObjectStorageEnabled()) {
  console.error("[media-worker] object storage is not configured — exit");
  process.exit(1);
}

if (databaseDialect() === "sqlite") {
  console.error(
    "[media-worker] SQLite cannot be shared across workers — configure DATABASE_URL (Postgres).",
  );
  process.exit(1);
}

let running = false;

const countPending = async () =>
  Lecture.count({ where: { mediaStatus: "pending" } });

const tick = async () => {
  if (running) return { processed: 0, queued: 0 };
  running = true;
  try {
    const result = await processPendingMediaJobs(batchSize);
    if (result.processed > 0) {
      console.log(`[media-worker] processed ${result.processed} lecture(s)`);
    } else if (result.queued > 0) {
      console.log(`[media-worker] ${result.queued} job(s) queued`);
    }
    return result;
  } catch (error) {
    console.error("[media-worker] tick failed:", error);
    return { processed: 0, queued: 0, error: error.message };
  } finally {
    running = false;
  }
};

const finishBurstWorker = async (reason) => {
  console.log(`[media-worker] burst idle (${reason}) — shutting down`);
  await sequelize.close();
  await shutdownBurstWorkerHost();
  process.exit(0);
};

const shutdown = async (signal) => {
  console.log(`[media-worker] received ${signal}, exiting`);
  await sequelize.close();
  await shutdownBurstWorkerHost();
  process.exit(0);
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

await sequelize.sync();
await ensurePlatformSchema(sequelize);
console.log(
  `[media-worker] started (db=${databaseDialect()}, burst=${burstMode}, interval=${intervalMs}ms, batch=${batchSize})`,
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (burstMode) {
  for (;;) {
    await tick();
    const pending = await countPending();
    if (pending === 0) {
      await finishBurstWorker("queue drained");
    }
    await sleep(intervalMs);
  }
} else {
  await tick();
  setInterval(tick, intervalMs);
}