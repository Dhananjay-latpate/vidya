import fs, { createWriteStream, promises as fsp } from "fs";
import path from "path";
import crypto from "crypto";
import { pipeline } from "stream/promises";
import { titleFromFilename } from "./bulkIngestScan.js";

const FILE_ID_PATTERNS = [
  /\/file\/d\/([a-zA-Z0-9_-]{10,})/,
  /[?&]id=([a-zA-Z0-9_-]{10,})/,
  /\/open\?id=([a-zA-Z0-9_-]{10,})/,
  /\/uc\?.*?id=([a-zA-Z0-9_-]{10,})/,
];

/**
 * Extract a Google Drive file id from a share / view / uc URL, or bare id.
 */
export const parseDriveFileId = (input) => {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{25,}$/.test(raw) && !raw.includes("/")) {
    return raw;
  }
  for (const pattern of FILE_ID_PATTERNS) {
    const match = raw.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
};

export const parseDriveLinksFile = async (filePath) => {
  const text = await fsp.readFile(filePath, "utf8");
  const lines = text.split(/\r?\n/);
  const entries = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // optional: title|url  or just url
    const pipe = trimmed.indexOf("|");
    if (pipe > 0) {
      const title = trimmed.slice(0, pipe).trim();
      const url = trimmed.slice(pipe + 1).trim();
      const fileId = parseDriveFileId(url);
      if (fileId) entries.push({ fileId, url, title: title || null });
      continue;
    }
    const fileId = parseDriveFileId(trimmed);
    if (fileId) entries.push({ fileId, url: trimmed, title: null });
  }
  return entries;
};

const cookieJarFrom = (response) => {
  const raw =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  const single = response.headers.get("set-cookie");
  const parts = raw.length ? raw : single ? [single] : [];
  return parts
    .map((cookie) => cookie.split(";")[0])
    .filter(Boolean)
    .join("; ");
};

const mergeCookies = (a, b) => {
  const map = new Map();
  for (const chunk of `${a};${b}`.split(";")) {
    const piece = chunk.trim();
    if (!piece || !piece.includes("=")) continue;
    const eq = piece.indexOf("=");
    map.set(piece.slice(0, eq), piece.slice(eq + 1));
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
};

const parseConfirmForm = (html) => {
  const id = html.match(/name="id"\s+value="([^"]+)"/i)?.[1];
  const confirm = html.match(/name="confirm"\s+value="([^"]+)"/i)?.[1];
  const uuid = html.match(/name="uuid"\s+value="([^"]+)"/i)?.[1];
  const nameSize = html.match(
    /uc-name-size[^>]*>[\s\S]*?<a[^>]*>([^<]+)<\/a>\s*\(([^)]+)\)/i,
  );
  return {
    id,
    confirm,
    uuid,
    filename: nameSize?.[1]?.trim() || null,
    sizeLabel: nameSize?.[2]?.trim() || null,
  };
};

const looksLikeHtml = (buffer) => {
  const head = buffer.slice(0, 64).toString("utf8").toLowerCase();
  return head.includes("<!doctype") || head.includes("<html");
};

/**
 * Download a publicly shared Drive file (anyone-with-link), including large
 * files that show the virus-scan warning interstitial.
 */
export const downloadSharedDriveFile = async (fileId, destPath, options = {}) => {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const base =
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download`;

  let cookies = "";
  let url = base;
  let filename = options.filenameHint || null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, {
      redirect: "follow",
      headers: cookies ? { Cookie: cookies } : undefined,
    });
    cookies = mergeCookies(cookies, cookieJarFrom(response));
    const contentType = response.headers.get("content-type") || "";

    if (!response.ok) {
      throw new Error(
        `Drive download failed HTTP ${response.status} for ${fileId}`,
      );
    }

    if (contentType.includes("text/html")) {
      const html = await response.text();
      const form = parseConfirmForm(html);
      if (!form.confirm || !form.id) {
        if (html.toLowerCase().includes("sign in") || html.includes("accounts.google")) {
          throw new Error(
            "Drive file is not publicly downloadable — share as Anyone with the link, or use a Google access token / service account",
          );
        }
        throw new Error("Drive returned HTML without a download confirm form");
      }
      filename = form.filename || filename;
      const params = new URLSearchParams({
        id: form.id,
        export: "download",
        confirm: form.confirm,
      });
      if (form.uuid) params.set("uuid", form.uuid);
      url = `https://drive.usercontent.google.com/download?${params.toString()}`;
      continue;
    }

    const total = Number(response.headers.get("content-length") || 0);
    const disposition = response.headers.get("content-disposition") || "";
    const named = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    if (named) {
      filename = decodeURIComponent(named[1] || named[2]);
    }

    if (!response.body) {
      throw new Error("Drive download response has no body");
    }

    const tmpPath = `${destPath}.partial`;
    await pipeline(response.body, createWriteStream(tmpPath));

    const probe = Buffer.alloc(64);
    const fh = await fsp.open(tmpPath, "r");
    try {
      await fh.read(probe, 0, 64, 0);
    } finally {
      await fh.close();
    }
    if (looksLikeHtml(probe)) {
      const html = await fsp.readFile(tmpPath, "utf8");
      await fsp.unlink(tmpPath).catch(() => {});
      const form = parseConfirmForm(html);
      if (!form.confirm) {
        throw new Error("Drive download saved HTML instead of video bytes");
      }
      filename = form.filename || filename;
      const params = new URLSearchParams({
        id: form.id || fileId,
        export: "download",
        confirm: form.confirm,
      });
      if (form.uuid) params.set("uuid", form.uuid);
      url = `https://drive.usercontent.google.com/download?${params.toString()}`;
      continue;
    }

    await fsp.rename(tmpPath, destPath);
    const stats = await fsp.stat(destPath);
    options.onProgress?.({
      sent: stats.size,
      total: total || stats.size,
      phase: "done",
    });
    return {
      fileId,
      destPath,
      filename: filename || `${fileId}.mp4`,
      size: stats.size,
    };
  }

  throw new Error(`Drive download did not complete for ${fileId}`);
};

const loadServiceAccount = () => {
  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const filePath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (inline) {
    return JSON.parse(inline);
  }
  if (filePath && fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }
  return null;
};

const base64url = (input) =>
  Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

const getServiceAccountAccessToken = async (sa) => {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/drive.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer
    .sign(sa.private_key)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const assertion = `${unsigned}.${signature}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || "Service account token exchange failed",
    );
  }
  return data.access_token;
};

export const resolveGoogleAccessToken = async () => {
  if (process.env.GOOGLE_ACCESS_TOKEN) {
    return process.env.GOOGLE_ACCESS_TOKEN;
  }
  const sa = loadServiceAccount();
  if (!sa) return null;
  return getServiceAccountAccessToken(sa);
};

export const fetchDriveFileMetadata = async (fileId, accessToken) => {
  const fields = "id,name,mimeType,size";
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${fields}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      data?.error?.message || `Drive metadata HTTP ${response.status}`,
    );
  }
  return data;
};

/**
 * Download via Drive API (service account / OAuth). Preferred for private files.
 * File must be shared with the service account email (or owned by the OAuth user).
 */
export const downloadDriveFileViaApi = async (
  fileId,
  destPath,
  accessToken,
  options = {},
) => {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const meta =
    options.metadata || (await fetchDriveFileMetadata(fileId, accessToken));
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Drive API download failed HTTP ${response.status}: ${text.slice(0, 200)}`,
    );
  }
  if (!response.body) throw new Error("Drive API response has no body");
  const tmpPath = `${destPath}.partial`;
  await pipeline(response.body, createWriteStream(tmpPath));
  await fsp.rename(tmpPath, destPath);
  const stats = await fsp.stat(destPath);
  return {
    fileId,
    destPath,
    filename: meta.name || `${fileId}.mp4`,
    size: stats.size,
    mimeType: meta.mimeType || null,
  };
};

/**
 * Resolve best download method for a Drive file id.
 */
export const downloadDriveLecture = async (fileId, destPath, options = {}) => {
  const token =
    options.accessToken !== undefined
      ? options.accessToken
      : await resolveGoogleAccessToken();

  if (token) {
    try {
      return await downloadDriveFileViaApi(fileId, destPath, token, options);
    } catch (error) {
      if (!options.allowSharedFallback) throw error;
      console.warn(
        `[drive] API download failed (${error.message}); trying public share download…`,
      );
    }
  }

  return downloadSharedDriveFile(fileId, destPath, options);
};

export const driveEntryToIngestFile = (entry, downloaded) => {
  const filename = downloaded.filename || `${entry.fileId}.mp4`;
  const title = entry.title || titleFromFilename(filename);
  return {
    absolutePath: downloaded.destPath,
    relativePath: `drive/${entry.fileId}/${filename}`,
    filename,
    title,
    ext: path.extname(filename).toLowerCase() || ".mp4",
    size: downloaded.size,
    sectionHint: entry.sectionHint || null,
    driveFileId: entry.fileId,
  };
};
