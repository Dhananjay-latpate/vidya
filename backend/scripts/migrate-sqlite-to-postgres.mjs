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
  CATALOG_MODELS,
  TABLE_SESSIONS,
  countOnSequelize,
  formatCountTable,
} from "./catalogCounts.mjs";

const sqlitePath = process.env.SQLITE_SOURCE_PATH || DB_PATH;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
  console.error("Set DATABASE_URL to a postgres:// connection string");
  process.exit(1);
}

const sqlite = buildSequelize({ dialect: "sqlite", storage: sqlitePath });

const MODEL_ORDER = CATALOG_MODELS;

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

const truncatePostgresCatalog = async (target) => {
  if (process.env.MIGRATE_TRUNCATE_POSTGRES !== "true") {
    console.error(
      "Refusing truncate: set MIGRATE_TRUNCATE_POSTGRES=true to wipe Postgres catalog tables first.",
    );
    process.exit(1);
  }
  const tableNames = [
    ...MODEL_ORDER.map((Model) => `"${Model.getTableName()}"`),
    `"${TABLE_SESSIONS}"`,
  ];
  await target.query(`TRUNCATE ${tableNames.join(", ")} CASCADE`);
  console.log("Postgres catalog tables truncated");
};

const main = async () => {
  const target = (await import("../config/database.js")).default;
  await sqlite.authenticate();
  await target.authenticate();
  console.log(`SQLite: ${sqlitePath}`);
  console.log("Postgres: connected");

  const pgBefore = await countOnSequelize(target, "postgres");
  const sqliteCounts = await countOnSequelize(sqlite, "sqlite");
  console.log("\nBefore migrate — Postgres:");
  console.log(formatCountTable(pgBefore));
  console.log("\nSource — SQLite:");
  console.log(formatCountTable(sqliteCounts));

  const pgTotal = pgBefore.reduce((n, r) => n + r.count, 0);
  const sqliteTotal = sqliteCounts.reduce((n, r) => n + r.count, 0);

  if (process.env.MIGRATE_TRUNCATE_POSTGRES === "true" && pgTotal > 0) {
    await truncatePostgresCatalog(target);
  } else if (pgTotal > 0 && sqliteTotal > pgTotal) {
    console.error(
      "\nPostgres already has data but SQLite has more rows. Set MIGRATE_TRUNCATE_POSTGRES=true for a one-time full replace, or remove DATABASE_URL to stay on SQLite.",
    );
    process.exit(1);
  } else if (pgTotal > 0 && sqliteTotal > 0) {
    console.warn(
      "Postgres already has rows; non-empty tables are skipped. For a full SQLite copy, set MIGRATE_TRUNCATE_POSTGRES=true.",
    );
  }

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

  const pgAfter = await countOnSequelize(target, "postgres");
  console.log("\nAfter migrate — Postgres:");
  console.log(formatCountTable(pgAfter));

  await sqlite.close();
  await target.close();
  console.log(
    `\nDone. ${total} rows copied. Run: npm run db:verify-catalog -w backend`,
  );
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});