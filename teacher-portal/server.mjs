/**
 * Local/dev static+proxy helper. Production uses api-server.mjs (direct R2).
 * Prefer: `node api-server.mjs` with DATABASE_URL + STORAGE_* set.
 */
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createProxyMiddleware } from "http-proxy-middleware";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
const port = Number(process.env.PORT || 4173);
const apiTarget = process.env.VIDYA_API_URL;

if (!apiTarget) {
  console.warn(
    "[teacher-portal] For production use api-server.mjs with STORAGE_* + DATABASE_URL.",
  );
  console.warn(
    "[teacher-portal] VIDYA_API_URL unset — /api proxy disabled in this helper.",
  );
}

const app = express();

if (apiTarget) {
  app.use(
    "/api",
    createProxyMiddleware({
      target: apiTarget,
      changeOrigin: true,
      xfwd: true,
      pathRewrite: (p) => `/api${p}`,
    }),
  );
}

app.use(express.static(distDir, { maxAge: "1h", index: false }));
app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`[teacher-portal] static helper on :${port}`);
});
