# PostgreSQL on Railway (Phase D)

VIDYA uses **SQLite on the persistent volume** by default. For horizontal API scaling and safer concurrent writes, switch the app to **PostgreSQL** via `DATABASE_URL`.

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

## 2. Migrate existing SQLite data

During a short maintenance window (stop uploads if possible):

1. Note current SQLite path (`/data/database.sqlite` on Railway volume when `VIDYA_DATA_PATH=/data`).
2. **Do not remove** `DATABASE_URL` from the running service until migration is ready.
3. Run the copy script **once** with both connections (Railway **one-off** or local shell with copied files):

```bash
SQLITE_SOURCE_PATH=/data/database.sqlite \
DATABASE_URL='postgres://...' \
DATABASE_SSL=false \
npm run db:migrate-sqlite-to-postgres -w backend
```

The script:

- `sync()`s schema on Postgres
- Copies rows in FK order (skips tables that already have data)
- Copies `Sessions` for logged-in users

4. Set `DATABASE_URL` on the **vidya** service (if not already).
5. Redeploy. Logs should show: `Database ready (postgres)` and `Database & tables created!` (no `type "uuidv4" does not exist`).
6. Run the SQLite→Postgres copy script **before** or right after first successful sync if you need existing users/courses (empty Postgres = fresh DB until you migrate).
7. Smoke-test: login, catalog, playback grant, one studio upload.

**Crash loop after enabling Postgres?** Check deploy logs for `type "uuidv4" does not exist` — upgrade to a build that includes the `User.featuredCourse` UUID fix, or temporarily **remove `DATABASE_URL`** to fall back to SQLite on the volume until the fix is deployed.

## 3. Rollback

Remove `DATABASE_URL` from Railway and redeploy → app falls back to SQLite on the volume (data unchanged until you delete the volume).

## 4. What stays on the volume

Even with Postgres, **media library paths**, keys, and assets still use `VIDYA_DATA_PATH` / `/data` unless you move lectures fully to R2.

---

Related: [production-scaling-cost.md](./production-scaling-cost.md) Phase D.