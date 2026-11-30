import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const configPath = path.join(root, "brand.config.json");

const envOverride = (key, fallback) => {
  const envKey = `BRAND_${key.replace(/([A-Z])/g, "_$1").toUpperCase()}`;
  return process.env[envKey] || fallback;
};

const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const appName = envOverride("appName", config.appName);
const shortName = envOverride("shortName", config.shortName);
const pageTitle = envOverride(
  "pageTitle",
  config.pageTitle || `${appName} — Lecture Media Server`,
);

const manifest = {
  short_name: shortName,
  name: appName,
  icons: [
    { src: "favicon.ico", sizes: "64x64 32x32 24x24 16x16", type: "image/x-icon" },
    { src: "logo192.png", type: "image/png", sizes: "192x192" },
    { src: "logo512.png", type: "image/png", sizes: "512x512" },
  ],
  start_url: ".",
  display: "standalone",
  theme_color: "#000000",
  background_color: "#ffffff",
};

fs.writeFileSync(
  path.join(root, "public/manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

const indexPath = path.join(root, "index.html");
let indexHtml = fs.readFileSync(indexPath, "utf8");
indexHtml = indexHtml.replace(
  /<title>[^<]*<\/title>/,
  `<title>${pageTitle}</title>`,
);
indexHtml = indexHtml.replace(
  /content="A self-hosted media server for educational video lectures\."/,
  `content="${config.tagline}"`,
);
fs.writeFileSync(indexPath, indexHtml);

console.log(`[sync-brand] ${shortName} / ${appName}`);