# PostgreSQL on Railway (Phase D)

VIDYA uses **SQLite on the persistent volume** by default. For horizontal API scaling and safer concurrent writes, switch the app to **PostgreSQL** via `DATABASE_URL`.

Production host (current): `https://vidya-production-ec1d03bb.up.railway.app`

## 1. Add Postgres in Railway

1. Project → **New** → **Database** → **PostgreSQL**.
2. On the **vidya** web service → **Variables** → add:

```text
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

Use the exact reference name Railway shows for your Postgres service.

3. **Internal networking (recommended):** Railway’s private `DATABASE_URL` usually does not need SSL. If connects fail, set:

```text
DATABASE_SSL=false
```

4. **Public URL / SSL:** If you must use a public proxy URL with `sslmode=require`, set:

```text
DATABASE_SSL=true
```

Optional pool size:

```text
DATABASE_POOL_MAX=10
```

Keep `VIDYA_DATA_PATH=/data` so media paths and the legacy SQLite file stay on the volume.

## 2. Verify catalog (before and after migrate)

On the **vidya** service (needs the volume and `DATABASE_URL`):

```bash
SQLITE_SOURCE_PATH=/data/database.sqlite DATABASE_SSL=false \
  npm run db:verify-catalog -w backend
```

From repo root:

```bash
SQLITE_SOURCE_PATH=/data/database.sqlite DATABASE_SSL=false \
  npm run db:verify-catalog
```

The script prints per-table row counts for Postgres and SQLite, then flags tables where SQLite has data Postgres is missing.

- Exit `0` — counts look consistent.
- Exit `2` — migrate (or investigate) recommended.
- Missing SQLite file — Postgres-only summary (e.g. local dev without volume).

### Partial Postgres (common after first deploy)

If the app already synced schema on Postgres, you may see **thin** catalog data (a few test users/courses) while SQLite on the volume still holds the full library. The migrate script **skips any table that already has rows** unless you truncate first.

**Safe full copy from volume SQLite:**

1. Run **verify** and note SQLite vs Postgres totals.
2. Schedule a short window (pause Teaching uploads if possible).
3. Run migrate with **one-time truncate** (wipes Postgres catalog tables only — not R2, not volume media files):

```bash
SQLITE_SOURCE_PATH=/data/database.sqlite \
DATABASE_SSL=false \
MIGRATE_TRUNCATE_POSTGRES=true \
  npm run db:migrate-sqlite-to-postgres -w backend
```

4. Run **verify** again → exit `0`.
5. Smoke-test (below).

**Do not** set `MIGRATE_TRUNCATE_POSTGRES=true` on a Postgres DB that already has production-only data you cannot recreate from SQLite.

## 3. Migrate SQLite → Postgres (runbook)

### Where to run

| Environment | How |
|-------------|-----|
| **Railway production** | Dashboard → **vidya** service → **Shell**, or `railway ssh` linked to the project (CLI on your machine). |
| **Local** | Copy `database.sqlite` and set `DATABASE_URL` to a dev Postgres instance. |

SQLite path on Railway when `VIDYA_DATA_PATH=/data`:

```text
/data/database.sqlite
```

### Steps

1. **Pre-check:** `npm run db:verify-catalog` (see §2).
2. If Postgres is empty or you accept truncate: run migrate (§2 command without truncate if Postgres is empty).
3. If Postgres has partial rows and SQLite has more: use `MIGRATE_TRUNCATE_POSTGRES=true` (§2).
4. Migrate command (inherits `DATABASE_URL` from the service):

```bash
SQLITE_SOURCE_PATH=/data/database.sqlite \
DATABASE_SSL=false \
npm run db:migrate-sqlite-to-postgres -w backend
```

The script:

- Prints before/after count tables
- `sync()`s schema on Postgres
- Copies rows in FK order (Users → … → TrackingSystem)
- Copies `Sessions` for existing logins
- Skips non-empty Postgres tables unless you truncated

5. **Post-check:** `npm run db:verify-catalog` again.
6. Redeploy if you changed env vars; logs should show `Database ready (postgres)`.

### Smoke-test checklist

- [ ] Login (admin + learner if applicable)
- [ ] Home / categories load (no empty catalog)
- [ ] Open a course → lectures list
- [ ] Playback (HLS grant / stream starts)
- [ ] Settings → Teaching: small test upload (optional)
- [ ] Progress / bookmarks if you rely on them

### Rollback

Remove `DATABASE_URL` from Railway and redeploy → app falls back to SQLite on the volume (unchanged until you delete the volume). Postgres data remains in the database service if you need it later.

## 4. Troubleshooting

**Crash loop after enabling Postgres?** Check deploy logs for `type "uuidv4" does not exist` — use a build with the `User.featuredCourse` UUID fix, or temporarily remove `DATABASE_URL` to fall back to SQLite until deployed.

**Migrate exits: “Postgres already has data but SQLite has more”** — run verify, then migrate with `MIGRATE_TRUNCATE_POSTGRES=true` during a maintenance window.

**Migrate copied 0 rows** — Postgres tables already had rows; truncate or use an empty Postgres database.

**SSL errors** — set `DATABASE_SSL=false` for private Railway URLs.

## 5. What stays on the volume

Even with Postgres, **media library paths**, keys, and on-disk assets still use `VIDYA_DATA_PATH` / `/data` unless lectures are fully on R2.

---

Related: [production-scaling-cost.md](./production-scaling-cost.md) Phase D, [cloudflare-r2-railway.md](./cloudflare-r2-railway.md).