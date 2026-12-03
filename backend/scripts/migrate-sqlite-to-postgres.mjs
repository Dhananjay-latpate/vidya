/**
 * One-time copy from SQLite volume to PostgreSQL (Railway Phase D).
 *
 *   SQLITE_SOURCE_PATH=/data/database.sqlite \
 *   DATABASE_URL=postgres://... \
 *   DATABASE_SSL=false \
 *   node backend/scripts/migrate-sqlite-to-postgres.mjs
 */
import { QueryTypes } from "sequelize";
import { DB_PATH } from "../config/path.js";
import { buildSequelize } from "../config/database.js";
import {
  User,
  Server,
  Category,
  Instructor,
  CourseFolder,
  Course,
  Section,
  Lecture,
  PathFile,
  TagsAndBookmark,
  LectureProgress,
  CourseProgress,
  DailyWatch,
  Enrollment,
  Announcement,
  TrackingSystem,
} from "../models/index.js";

const sqlitePath = process.env.SQLITE_SOURCE_PATH || DB_PATH;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
  console.error("Set DATABASE_URL to a postgres:// connection string");
  process.exit(1);
}

const sqlite = buildSequelize({ dialect: "sqlite", storage: sqlitePath });

const MODEL_ORDER = [
  User,
  Server,
  Category,
  Instructor,
  CourseFolder,
  Course,
  Section,
  Lecture,
  PathFile,
  TagsAndBookmark,
  LectureProgress,
  CourseProgress,
  DailyWatch,
  Enrollment,
  Announcement,
  TrackingSystem,
];

const copySessions = async (target) => {
  const tableName = "Sessions";
  let rows = [];
  try {
    rows = await sqlite.query(`SELECT * FROM "${tableName}"`, {
      type: QueryTypes.SELECT,
    });
  } catch {
    return 0;
  }
  if (!rows.length) return 0;

  const existing = await target.query(
    `SELECT COUNT(*)::int AS c FROM "${tableName}"`,
    { type: QueryTypes.SELECT },
  );
  if (existing[0]?.c > 0) {
    console.log(`[skip] ${tableName} (already has rows)`);
    return 0;
  }

  for (const row of rows) {
    const keys = Object.keys(row);
    const cols = keys.map((k) => `"${k}"`).join(", ");
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
    await target.query(
      `INSERT INTO "${tableName}" (${cols}) VALUES (${placeholders})`,
      { bind: keys.map((k) => row[k]) },
    );
  }
  console.log(`[copied] ${tableName}: ${rows.length}`);
  return rows.length;
};

const main = async () => {
  const target = (await import("../config/database.js")).default;
  await sqlite.authenticate();
  await target.authenticate();
  console.log(`SQLite: ${sqlitePath}`);
  console.log("Postgres: connected");

  await target.sync({ alter: false });
  console.log("Postgres schema synced");

  let total = 0;
  for (const Model of MODEL_ORDER) {
    const tableName = Model.getTableName();
    let rows = [];
    try {
      rows = await sqlite.query(`SELECT * FROM "${tableName}"`, {
        type: QueryTypes.SELECT,
      });
    } catch {
      console.log(`[skip] ${tableName} (missing in SQLite)`);
      continue;
    }
    if (!rows.length) {
      console.log(`[empty] ${tableName}`);
      continue;
    }

    const existing = await Model.count();
    if (existing > 0) {
      console.log(`[skip] ${tableName} (Postgres already has data)`);
      continue;
    }

    await Model.bulkCreate(rows, {
      validate: false,
      hooks: false,
      individualHooks: false,
    });
    console.log(`[copied] ${tableName}: ${rows.length}`);
    total += rows.length;
  }

  total += await copySessions(target);

  await sqlite.close();
  await target.close();
  console.log(`Done. ${total} rows copied. Point vidya service at DATABASE_URL and redeploy.`);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});