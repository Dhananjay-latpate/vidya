/**
 * Compare SQLite volume vs Postgres catalog row counts.
 *
 * On Railway (vidya service shell):
 *   SQLITE_SOURCE_PATH=/data/database.sqlite DATABASE_SSL=false \
 *     node backend/scripts/verify-catalog.mjs
 */
import fs from "fs";
import { DB_PATH } from "../config/path.js";
import { buildSequelize } from "../config/database.js";
import { countOnSequelize, formatCountTable } from "./catalogCounts.mjs";

const sqlitePath = process.env.SQLITE_SOURCE_PATH || DB_PATH;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
  console.error("Set DATABASE_URL to a postgres:// connection string");
  process.exit(1);
}

const sqliteExists = fs.existsSync(sqlitePath);

const main = async () => {
  const postgres = (await import("../config/database.js")).default;
  await postgres.authenticate();

  const pgRows = await countOnSequelize(postgres, "postgres");
  console.log("Postgres catalog:\n");
  console.log(formatCountTable(pgRows));
  console.log(`\nPostgres total rows: ${pgRows.reduce((n, r) => n + r.count, 0)}`);

  if (!sqliteExists) {
    console.warn(`\nSQLite not found at ${sqlitePath} — skip comparison.`);
    await postgres.close();
    process.exit(0);
  }

  const sqlite = buildSequelize({ dialect: "sqlite", storage: sqlitePath });
  await sqlite.authenticate();
  const sqliteRows = await countOnSequelize(sqlite, "sqlite");

  console.log(`\nSQLite (${sqlitePath}):\n`);
  console.log(formatCountTable(sqliteRows));
  console.log(
    `\nSQLite total rows: ${sqliteRows.reduce((n, r) => n + r.count, 0)}`,
  );

  console.log("\nComparison (sqlite → postgres):\n");
  let needsMigrate = false;
  const pgMap = Object.fromEntries(pgRows.map((r) => [r.table, r.count]));
  for (const row of sqliteRows) {
    const pg = pgMap[row.table] ?? 0;
    let status = "ok";
    if (row.count > 0 && pg === 0) {
      status = "MISSING in Postgres — run migrate";
      needsMigrate = true;
    } else if (row.count > pg && row.count > 0) {
      status = "Postgres has fewer rows — migrate or merge";
      needsMigrate = true;
    } else if (pg > 0 && row.count === 0) {
      status = "Postgres-only (ok if created after switch)";
    }
    console.log(
      `${row.table}: sqlite=${row.count} postgres=${pg}  → ${status}`,
    );
  }

  await sqlite.close();
  await postgres.close();

  if (needsMigrate) {
    console.log(
      "\nAction: run db:migrate-sqlite-to-postgres (see docs/postgres-railway.md).",
    );
    console.log(
      "If Postgres already has partial test rows, set MIGRATE_TRUNCATE_POSTGRES=true for a one-time full replace.",
    );
    process.exit(2);
  }
  console.log("\nCatalog looks consistent.");
  process.exit(0);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});