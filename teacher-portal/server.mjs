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
    "[teacher-portal] VIDYA_API_URL is not set — /api proxy will fail until it points at the main VIDYA service",
  );
}

const app = express();

if (apiTarget) {
  // Express strips the "/api" mount prefix from req.url; put it back so the
  // upstream VIDYA service receives /api/upload-gate/...
  app.use(
    "/api",
    createProxyMiddleware({
      target: apiTarget,
      changeOrigin: true,
      xfwd: true,
      pathRewrite: (path) => `/api${path}`,
    }),
  );
}

app.use(express.static(distDir, { maxAge: "1h", index: false }));

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`[teacher-portal] listening on :${port}`);
  if (apiTarget) console.log(`[teacher-portal] API proxy → ${apiTarget}`);
});
