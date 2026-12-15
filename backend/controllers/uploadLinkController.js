import {
  Course,
  Lecture,
  Section,
  UploadLink,
} from "../models/index.js";
import { isCourseOwner } from "../services/entitlement.js";
import {
  clearPinFailures,
  generatePublicToken,
  generateSixDigitPin,
  hashPin,
  isValidPinFormat,
  isValidUnlockPinFormat,
  linkIsUsable,
  matchesAdminPin,
  normalizeUnlockPin,
  recordFailedPin,
  SESSION_TTL_SECONDS,
  signAdminSession,
  signUploadSession,
  verifyPin,
} from "../services/uploadLinkAuth.js";
import { headObject } from "../utils/objectStorage.js";
import { isObjectStorageEnabled } from "../config/features.js";

const assertCourseStaff = (user, course) => {
  if (user?.role === "admin") return true;
  return isCourseOwner(user, course);
};

const publicBaseUrl = (req) => {
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const host = req.get("x-forwarded-host") || req.get("host");
  return `${proto}://${host}`;
};

/** Prefer the standalone teacher-portal origin when configured. */
const teacherPortalBaseUrl = (req) => {
  const configured = String(process.env.TEACHER_PORTAL_BASE_URL || "")
    .trim()
    .replace(/\/$/, "");
  if (configured) return configured;
  return publicBaseUrl(req);
};

const serializeStaffLink = (link, req, pinOnce = null) => {
  const token = link.publicToken;
  const portalBase = teacherPortalBaseUrl(req);
  const usesStandalonePortal = Boolean(
    String(process.env.TEACHER_PORTAL_BASE_URL || "").trim(),
  );
  const path = usesStandalonePortal ? `/${token}` : `/upload/${token}`;
  return {
    id: link.id,
    batchLabel: link.batchLabel,
    courseId: link.courseId,
    sectionId: link.sectionId,
    isActive: link.isActive,
    expiresAt: link.expiresAt,
    maxUploads: link.maxUploads,
    uploadCount: link.uploadCount,
    createdAt: link.createdAt,
    lastUsedAt: link.lastUsedAt,
    path,
    url: `${portalBase}${path}`,
    portalStandalone: usesStandalonePortal,
    /** Plain PIN is only returned at creation time. */
    pin: pinOnce,
  };
};

export const createUploadLink = async (req, res) => {
  try {
    const courseId = req.body?.courseId;
    const batchLabel = String(req.body?.batchLabel || "")
      .trim()
      .slice(0, 160);
    if (!courseId || !batchLabel) {
      return res
        .status(400)
        .json({ message: "batchLabel and courseId are required" });
    }

    const course = await Course.findByPk(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }
    if (!assertCourseStaff(req.user, course)) {
      return res.status(403).json({ message: "Not allowed" });
    }

    let sectionId = req.body?.sectionId || null;
    if (sectionId) {
      const section = await Section.findOne({
        where: { id: sectionId, CourseId: course.id },
      });
      if (!section) {
        return res.status(400).json({ message: "Section not found on course" });
      }
    } else {
      const first = await Section.findOne({
        where: { CourseId: course.id },
        order: [["order", "ASC"]],
      });
      sectionId = first?.id || null;
    }

    let expiresAt = null;
    if (req.body?.expiresInDays != null) {
      const days = Number(req.body.expiresInDays);
      if (Number.isFinite(days) && days > 0) {
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      }
    } else if (req.body?.expiresAt) {
      expiresAt = new Date(req.body.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) expiresAt = null;
    }

    let maxUploads = null;
    if (req.body?.maxUploads != null && req.body.maxUploads !== "") {
      const n = Number(req.body.maxUploads);
      if (Number.isFinite(n) && n > 0) maxUploads = Math.floor(n);
    }

    const pin =
      isValidPinFormat(req.body?.pin) && req.body.pin
        ? String(req.body.pin)
        : generateSixDigitPin();
    const { hash, salt } = hashPin(pin);
    const publicToken = generatePublicToken();

    const link = await UploadLink.create({
      publicToken,
      batchLabel,
      pinHash: hash,
      pinSalt: salt,
      courseId: course.id,
      sectionId,
      createdByUserId: req.user.id,
      expiresAt,
      maxUploads,
    });

    res.status(201).json({
      message:
        "Share the URL and 6-digit PIN with the teacher. The PIN is shown only once.",
      link: serializeStaffLink(link, req, pin),
    });
  } catch (error) {
    console.error("[upload-link] create:", error);
    res.status(500).json({ message: "Could not create upload link" });
  }
};

export const listUploadLinks = async (req, res) => {
  try {
    const where = {};
    if (req.query?.courseId) where.courseId = req.query.courseId;

    const links = await UploadLink.findAll({
      where,
      order: [["createdAt", "DESC"]],
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName", "originalName", "ownerUserId"],
        },
      ],
    });

    const visible = links.filter((link) => {
      if (req.user.role === "admin") return true;
      return (
        link.createdByUserId === req.user.id ||
        isCourseOwner(req.user, link.course)
      );
    });

    res.json({
      links: visible.map((link) => ({
        ...serializeStaffLink(link, req, null),
        courseName:
          link.course?.cleanedName || link.course?.originalName || null,
      })),
    });
  } catch (error) {
    console.error("[upload-link] list:", error);
    res.status(500).json({ message: "Could not list upload links" });
  }
};

export const revokeUploadLink = async (req, res) => {
  try {
    const link = await UploadLink.findByPk(req.params.id, {
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "ownerUserId"],
        },
      ],
    });
    if (!link) {
      return res.status(404).json({ message: "Upload link not found" });
    }
    const allowed =
      req.user.role === "admin" ||
      link.createdByUserId === req.user.id ||
      isCourseOwner(req.user, link.course);
    if (!allowed) {
      return res.status(403).json({ message: "Not allowed" });
    }

    await link.update({ isActive: false });
    res.json({ ok: true, message: "Upload link revoked" });
  } catch (error) {
    console.error("[upload-link] revoke:", error);
    res.status(500).json({ message: "Could not revoke upload link" });
  }
};

export const getUploadGateMeta = async (req, res) => {
  try {
    const link = await UploadLink.findOne({
      where: { publicToken: req.params.token },
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName", "originalName"],
        },
      ],
    });
    if (!link) {
      return res.status(404).json({ message: "Upload link not found" });
    }

    const usable = linkIsUsable(link);
    res.json({
      batchLabel: link.batchLabel,
      courseName:
        link.course?.cleanedName || link.course?.originalName || null,
      requiresPin: true,
      isActive: link.isActive,
      expired: Boolean(
        link.expiresAt && new Date(link.expiresAt).getTime() < Date.now(),
      ),
      locked: Boolean(
        link.lockedUntil && new Date(link.lockedUntil).getTime() > Date.now(),
      ),
      usable: usable.ok,
      message: usable.ok ? null : usable.message,
    });
  } catch (error) {
    console.error("[upload-link] meta:", error);
    res.status(500).json({ message: "Could not load upload link" });
  }
};

export const unlockUploadGate = async (req, res) => {
  try {
    const rawPin = String(req.body?.pin || "").trim();
    if (!isValidUnlockPinFormat(rawPin)) {
      return res
        .status(400)
        .json({ message: "Enter the 6-character PIN" });
    }

    const link = await UploadLink.findOne({
      where: { publicToken: req.params.token },
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName", "originalName"],
        },
        {
          model: Section,
          as: "section",
          attributes: ["id", "cleanedName", "originalName", "order"],
          required: false,
        },
      ],
    });
    if (!link) {
      return res.status(404).json({ message: "Upload link not found" });
    }

    const sections = await Section.findAll({
      where: { CourseId: link.courseId },
      attributes: ["id", "cleanedName", "originalName", "order"],
      order: [["order", "ASC"]],
    });
    const sectionPayload = sections.map((section) => ({
      id: section.id,
      name: section.cleanedName || section.originalName,
    }));
    const courseName =
      link.course?.cleanedName || link.course?.originalName || null;

    // Admin PIN unlocks the inventory dashboard (does not require link upload quota).
    if (matchesAdminPin(rawPin)) {
      if (!link.isActive) {
        return res
          .status(410)
          .json({ message: "This upload link is revoked" });
      }
      const sessionToken = signAdminSession(link);
      return res.json({
        role: "admin",
        sessionToken,
        expiresInSeconds: SESSION_TTL_SECONDS,
        batchLabel: link.batchLabel,
        courseId: link.courseId,
        courseName,
        sectionId: link.sectionId,
        sections: sectionPayload,
        uploadCount: link.uploadCount,
        maxUploads: link.maxUploads,
      });
    }

    const usable = linkIsUsable(link);
    if (!usable.ok) {
      return res.status(usable.status).json({ message: usable.message });
    }

    const teacherPin = normalizeUnlockPin(rawPin);
    if (
      !isValidPinFormat(teacherPin) ||
      !verifyPin(teacherPin, link.pinHash, link.pinSalt)
    ) {
      await recordFailedPin(link);
      return res.status(401).json({ message: "Incorrect PIN" });
    }

    await clearPinFailures(link);
    await link.update({ lastUsedAt: new Date() });

    const sessionToken = signUploadSession(link);

    res.json({
      role: "teacher",
      sessionToken,
      expiresInSeconds: SESSION_TTL_SECONDS,
      batchLabel: link.batchLabel,
      courseId: link.courseId,
      courseName,
      sectionId: link.sectionId,
      sections: sectionPayload,
    });
  } catch (error) {
    console.error("[upload-link] unlock:", error);
    res.status(500).json({ message: "Could not unlock upload link" });
  }
};

const formatBytes = (bytes) => {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`;
};

const resolveObjectKey = (lecture) => {
  if (lecture.objectKey) return lecture.objectKey;
  const path = String(lecture.path || "");
  if (path.startsWith("r2://")) return path.slice(5);
  return null;
};

export const getUploadGateAdminInventory = async (req, res) => {
  try {
    const link = req.uploadLink;
    const course = await Course.findByPk(link.courseId, {
      attributes: ["id", "cleanedName", "originalName"],
    });

    const lectures = await Lecture.findAll({
      include: [
        {
          model: Section,
          as: "section",
          required: true,
          where: { CourseId: link.courseId },
          attributes: ["id", "cleanedName", "originalName", "order"],
        },
      ],
      order: [
        [{ model: Section, as: "section" }, "order", "ASC"],
        ["order", "ASC"],
        ["createdAt", "ASC"],
      ],
    });

    const storageEnabled = isObjectStorageEnabled();
    const sized = [];
    const concurrency = 6;
    for (let i = 0; i < lectures.length; i += concurrency) {
      const chunk = lectures.slice(i, i + concurrency);
      const rows = await Promise.all(
        chunk.map(async (lecture) => {
          const objectKey = resolveObjectKey(lecture);
          let bytes = null;
          let inCloud = false;
          if (storageEnabled && objectKey) {
            try {
              const head = await headObject(objectKey);
              bytes = Number(head.ContentLength);
              inCloud = true;
            } catch {
              inCloud = false;
            }
          }
          return {
            id: lecture.id,
            title: lecture.cleanedName || lecture.originalName,
            originalName: lecture.originalName,
            order: lecture.order,
            mediaStatus: lecture.mediaStatus,
            publishStatus: lecture.publishStatus,
            sectionId: lecture.section?.id || null,
            sectionName:
              lecture.section?.cleanedName ||
              lecture.section?.originalName ||
              null,
            objectKey,
            bytes: Number.isFinite(bytes) ? bytes : null,
            sizeLabel: formatBytes(bytes),
            inCloud,
            createdAt: lecture.createdAt,
            updatedAt: lecture.updatedAt,
            processingError: lecture.processingError || null,
          };
        }),
      );
      sized.push(...rows);
    }

    const totalBytes = sized.reduce(
      (sum, row) => sum + (Number(row.bytes) || 0),
      0,
    );
    const byStatus = sized.reduce((acc, row) => {
      const key = row.mediaStatus || "unknown";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    res.json({
      role: "admin",
      batchLabel: link.batchLabel,
      courseId: link.courseId,
      courseName: course?.cleanedName || course?.originalName || null,
      linkUploadCount: link.uploadCount,
      maxUploads: link.maxUploads,
      lectureCount: sized.length,
      inCloudCount: sized.filter((row) => row.inCloud).length,
      totalBytes,
      totalSizeLabel: formatBytes(totalBytes) || "0 B",
      byStatus,
      lectures: sized,
    });
  } catch (error) {
    console.error("[upload-link] admin inventory:", error);
    res.status(500).json({ message: "Could not load upload inventory" });
  }
};

export const getUploadGateTarget = async (req, res) => {
  try {
    const link = req.uploadLink;
    const course = await Course.findByPk(link.courseId, {
      attributes: ["id", "cleanedName", "originalName"],
    });
    const sections = await Section.findAll({
      where: { CourseId: link.courseId },
      attributes: ["id", "cleanedName", "originalName", "order"],
      order: [["order", "ASC"]],
    });

    res.json({
      batchLabel: link.batchLabel,
      courseId: link.courseId,
      courseName: course?.cleanedName || course?.originalName || null,
      sectionId: link.sectionId,
      uploadCount: link.uploadCount,
      maxUploads: link.maxUploads,
      sections: sections.map((section) => ({
        id: section.id,
        name: section.cleanedName || section.originalName,
      })),
    });
  } catch (error) {
    console.error("[upload-link] target:", error);
    res.status(500).json({ message: "Could not load upload target" });
  }
};
