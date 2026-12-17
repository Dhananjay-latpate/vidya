// Temporary Railway Function (Bun) used by firebase-to-r2.mjs. It hands out short-lived (24 h)
// presigned PUT links so a machine without R2 credentials can upload to the bucket.
// It can only sign keys shaped like lectures/fb_<lessonId>/master.<ext>. Deploy it with the
// variables below, run the transfer, then delete the function.
//
// Variables: R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (use the app's
// STORAGE_* values), SIGNER_SECRET.
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const SECRET = Bun.env.SIGNER_SECRET || "";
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

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return Response.json({ ok: true });
    if (url.pathname !== "/sign" || req.method !== "POST") return new Response("Not found", { status: 404 });
    if (!SECRET || req.headers.get("x-signer-secret") !== SECRET) {
      return Response.json({ message: "Unauthorized" }, { status: 401 });
    }
    try {
      const { items } = (await req.json()) as { items: { key: string; contentType: string }[] };
      const urls: Record<string, string> = {};
      for (const item of items) {
        if (!/^lectures\/fb_[A-Za-z0-9_\-]+\/master\.[a-z0-9]+$/i.test(item.key)) {
          throw new Error("key not allowed: " + item.key);
        }
        urls[item.key] = await getSignedUrl(
          s3,
          new PutObjectCommand({ Bucket: bucket, Key: item.key, ContentType: item.contentType }),
          { expiresIn: 24 * 3600 },
        );
      }
      return Response.json({ urls });
    } catch (e: any) {
      console.error("sign failed", e?.message || e);
      return Response.json({ message: e?.message || String(e) }, { status: 400 });
    }
  },
});
