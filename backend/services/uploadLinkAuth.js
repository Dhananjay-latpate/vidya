import crypto from "crypto";
import jwt from "jsonwebtoken";
import { jwtSecret } from "../config/secrets.js";

const PIN_LENGTH = 6;
const MAX_FAILED_ATTEMPTS = 8;
const LOCK_MINUTES = 15;
const SESSION_TTL_SECONDS = 8 * 60 * 60;

export const generateSixDigitPin = () => {
  const n = crypto.randomInt(0, 1_000_000);
  return String(n).padStart(PIN_LENGTH, "0");
};

export const generatePublicToken = () =>
  crypto.randomBytes(18).toString("base64url");

export const hashPin = (pin, salt = crypto.randomBytes(16).toString("hex")) => {
  const hash = crypto.pbkdf2Sync(String(pin), salt, 100_000, 64, "sha512");
  return { hash: hash.toString("hex"), salt };
};

export const verifyPin = (pin, pinHash, pinSalt) => {
  try {
    const incoming = crypto
      .pbkdf2Sync(String(pin), pinSalt, 100_000, 64, "sha512")
      .toString("hex");
    return crypto.timingSafeEqual(
      Buffer.from(incoming),
      Buffer.from(pinHash),
    );
  } catch {
    return false;
  }
};

export const isValidPinFormat = (pin) => /^\d{6}$/.test(String(pin || ""));

/** Teacher PIN is 6 digits; admin PIN is 6 alphanumeric (e.g. ACRA50). */
export const isValidUnlockPinFormat = (pin) =>
  /^[A-Za-z0-9]{6}$/.test(String(pin || "").trim());

export const normalizeUnlockPin = (pin) =>
  String(pin || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();

/**
 * Portal-wide admin PIN (not per-link). Default ACRA50.
 * Set TEACHER_PORTAL_ADMIN_PIN to override.
 */
export const getConfiguredAdminPin = () =>
  normalizeUnlockPin(process.env.TEACHER_PORTAL_ADMIN_PIN || "ACRA50");

export const matchesAdminPin = (pin) => {
  const incoming = normalizeUnlockPin(pin);
  const expected = getConfiguredAdminPin();
  if (!incoming || !expected || incoming.length !== expected.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(
      Buffer.from(incoming),
      Buffer.from(expected),
    );
  } catch {
    return false;
  }
};

export const linkIsUsable = (link) => {
  if (!link?.isActive) {
    return { ok: false, status: 410, message: "This upload link is revoked" };
  }
  if (link.expiresAt && new Date(link.expiresAt).getTime() < Date.now()) {
    return { ok: false, status: 410, message: "This upload link has expired" };
  }
  if (
    link.maxUploads != null &&
    Number(link.uploadCount) >= Number(link.maxUploads)
  ) {
    return {
      ok: false,
      status: 429,
      message: "Upload limit reached for this link",
    };
  }
  if (link.lockedUntil && new Date(link.lockedUntil).getTime() > Date.now()) {
    return {
      ok: false,
      status: 429,
      message: "Too many wrong PIN attempts — try again later",
    };
  }
  return { ok: true };
};

export const recordFailedPin = async (link) => {
  const failed = Number(link.failedPinAttempts || 0) + 1;
  const patch = { failedPinAttempts: failed };
  if (failed >= MAX_FAILED_ATTEMPTS) {
    patch.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
    patch.failedPinAttempts = 0;
  }
  await link.update(patch);
};

export const clearPinFailures = async (link) => {
  if (link.failedPinAttempts || link.lockedUntil) {
    await link.update({ failedPinAttempts: 0, lockedUntil: null });
  }
};

export const signUploadSession = (link) =>
  jwt.sign(
    {
      typ: "upload-link",
      role: "teacher",
      linkId: link.id,
      courseId: link.courseId,
      sectionId: link.sectionId || null,
      createdByUserId: link.createdByUserId,
    },
    jwtSecret,
    { expiresIn: SESSION_TTL_SECONDS },
  );

export const signAdminSession = (link) =>
  jwt.sign(
    {
      typ: "upload-admin",
      role: "admin",
      linkId: link.id,
      courseId: link.courseId,
      sectionId: link.sectionId || null,
    },
    jwtSecret,
    { expiresIn: SESSION_TTL_SECONDS },
  );

export const verifyUploadSession = (token) => {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (decoded?.typ !== "upload-link" || !decoded.linkId) return null;
    return decoded;
  } catch {
    return null;
  }
};

export const verifyAdminSession = (token) => {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (decoded?.typ !== "upload-admin" || !decoded.linkId) return null;
    return decoded;
  } catch {
    return null;
  }
};

export const extractBearerToken = (req) => {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  return req.headers["x-upload-session"] || null;
};

export { SESSION_TTL_SECONDS, MAX_FAILED_ATTEMPTS, LOCK_MINUTES, PIN_LENGTH };
