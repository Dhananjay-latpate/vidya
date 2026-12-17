// Temporary Railway Function (Bun) that produces source.json for publish.mjs:
// the catalog rows plus 6-day signed R2 download links for every master video.
// Deploy it with the DB and R2 variables below, call GET /source with the
// x-export-secret header, then delete the function. Keep the output private.
//
// Variables: DATABASE_URL, R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY (use the app's STORAGE_* values), EXPORT_SECRET.
import { S3Client, ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const SECRET = Bun.env.EXPORT_SECRET || "";
const bucket = Bun.env.R2_BUCKET!;
const s3 = new S3Client({
  region: "auto",
  endpoint: Bun.env.R2_ENDPOINT!,
  credentials: {
    accessKeyId: Bun.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: Bun.env.R2_SECRET_ACCESS_KEY!,
  },
  forcePathStyle: true,
});

const withTimeout = <T,>(p: Promise<T>, ms: number, label: string) =>
  Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

async function build() {
  const sql = new Bun.sql(Bun.env.DATABASE_URL!, { max: 1, idleTimeout: 5, connectionTimeout: 15 });
  const rows = await withTimeout(
    sql`
    SELECT l.id, COALESCE(l."cleanedName", l."originalName") AS title, l."originalName", l."objectKey",
           l."createdAt", l."mediaStatus", l.duration,
           COALESCE(s."cleanedName", s."originalName") AS "sectionName"
    FROM "Lectures" l JOIN "Sections" s ON s.id = l."SectionId"
    WHERE l."objectKey" IS NOT NULL`,
    20000,
    "db query",
  );
  const objects: { key: string; size: number; url: string }[] = [];
  let token: string | undefined;
  do {
    const page: any = await withTimeout(
      s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: "lectures/", ContinuationToken: token })),
      30000,
      "r2 list",
    );
    for (const o of page.Contents || []) {
      if (/\/master\.[a-z0-9]+$/i.test(o.Key!)) {
        const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: o.Key! }), {
          expiresIn: 6 * 24 * 3600,
        });
        objects.push({ key: o.Key!, size: o.Size!, url });
      }
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return { generatedAt: new Date().toISOString(), rows: Array.from(rows), objects };
}

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return Response.json({ ok: true });
    if (url.pathname !== "/source") return new Response("Not found", { status: 404 });
    if (!SECRET || req.headers.get("x-export-secret") !== SECRET) {
      return Response.json({ message: "Unauthorized" }, { status: 401 });
    }
    try {
      return Response.json(await build());
    } catch (e: any) {
      console.error("export failed", e?.message || e);
      return Response.json({ message: e?.message || String(e) }, { status: 500 });
    }
  },
});
