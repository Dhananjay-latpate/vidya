/**
 * CLI wrapper — same logic as POST /api/admin/wipe-video-catalog.
 *
 *   CONFIRM_WIPE_CATALOG=true node backend/scripts/wipe-video-catalog.mjs
 */
import { wipeVideoCatalog } from "../services/wipeVideoCatalog.js";
import sequelize from "../config/database.js";

if (process.env.CONFIRM_WIPE_CATALOG !== "true") {
  console.error(
    "Refusing run: set CONFIRM_WIPE_CATALOG=true to wipe all video catalog content.",
  );
  process.exit(1);
}

try {
  const result = await wipeVideoCatalog();
  console.log("Before:\n", result.countsTableBefore);
  console.log("Summary before:", result.before.summary);
  console.log("After:\n", result.countsTableAfter);
  console.log("Summary after:", result.after.summary);
  console.log("Disk:", result.disk);
  console.log("R2:", result.r2);
} catch (err) {
  console.error(err);
  process.exit(1);
} finally {
  await sequelize.close();
}