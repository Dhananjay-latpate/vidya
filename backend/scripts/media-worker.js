import { processPendingMediaJobs } from "../services/mediaPipeline.js";
import sequelize from "../config/database.js";
import { ensurePlatformSchema } from "../utils/platformSchema.js";

const intervalMs = Number(process.env.MEDIA_WORKER_INTERVAL_MS || 15_000);

const tick = async () => {
  const result = await processPendingMediaJobs();
  if (result.processed > 0) {
    console.log(`[media-worker] processed ${result.processed} lecture(s)`);
  }
};

await sequelize.sync();
await ensurePlatformSchema(sequelize);
console.log(`[media-worker] started (interval ${intervalMs}ms)`);

await tick();
setInterval(tick, intervalMs);