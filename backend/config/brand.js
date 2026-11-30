import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.join(__dirname, "../..");
const brandConfigPath = path.join(repoRoot, "brand.config.json");

const envKey = (key) => {
  const envName = `BRAND_${key.replace(/([A-Z])/g, "_$1").toUpperCase()}`;
  return process.env[envName];
};

const loadDefaults = () => {
  try {
    const raw = fs.readFileSync(brandConfigPath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    console.warn("[brand] brand.config.json not found, using built-in fallback:", error.message);
    return {
      appName: "Eklavya Foundation",
      shortName: "Eklavya",
      serverName: "Eklavya Foundation",
      tagline: "A media server for video lectures",
      welcomeDescription:
        "Inspired by Eklavya's dedication to learning, this platform helps your community organize educational video lectures.",
      publisher: "Eklavya Foundation",
      website: "",
      pageTitle: "Eklavya Foundation — Lecture Media Server",
    };
  }
};

const defaults = loadDefaults();

const pick = (key, fallback) => {
  const fromEnv = envKey(key);
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  return defaults[key] ?? fallback;
};

export const getBrand = () => ({
  appName: pick("appName", "Eklavya Foundation"),
  shortName: pick("shortName", "Eklavya"),
  serverName: pick("serverName", pick("appName", "Eklavya Foundation")),
  tagline: pick("tagline", "A media server for video lectures"),
  welcomeDescription: pick(
    "welcomeDescription",
    defaults.welcomeDescription || "",
  ),
  publisher: pick("publisher", "Eklavya Foundation"),
  website: pick("website", ""),
  pageTitle: pick(
    "pageTitle",
    `${pick("appName", "Eklavya Foundation")} — Lecture Media Server`,
  ),
});

export default getBrand;