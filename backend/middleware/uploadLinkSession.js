import { UploadLink } from "../models/index.js";
import {
  extractBearerToken,
  linkIsUsable,
  verifyAdminSession,
  verifyUploadSession,
} from "../services/uploadLinkAuth.js";

/**
 * Requires a valid post-PIN JWT for the public upload gate.
 * Sets req.uploadSession and req.uploadLink.
 */
export const requireUploadLinkSession = async (req, res, next) => {
  try {
    const token = extractBearerToken(req);
    const session = verifyUploadSession(token);
    if (!session) {
      return res.status(401).json({ message: "Unlock this link with the PIN first" });
    }

    const publicToken = req.params.token;
    const link = await UploadLink.findByPk(session.linkId);
    if (!link || link.publicToken !== publicToken) {
      return res.status(401).json({ message: "Upload session is invalid" });
    }

    const usable = linkIsUsable(link);
    if (!usable.ok) {
      return res.status(usable.status).json({ message: usable.message });
    }

    if (session.courseId !== link.courseId) {
      return res.status(401).json({ message: "Upload session mismatch" });
    }

    req.uploadSession = session;
    req.uploadLink = link;
    next();
  } catch (error) {
    console.error("[upload-link] session middleware:", error);
    res.status(500).json({ message: "Could not validate upload session" });
  }
};

/**
 * Requires admin PIN session for inventory / monitoring.
 * Admin can view even when the teacher link is upload-locked.
 */
export const requireUploadAdminSession = async (req, res, next) => {
  try {
    const token = extractBearerToken(req);
    const session = verifyAdminSession(token);
    if (!session) {
      return res
        .status(401)
        .json({ message: "Unlock with the admin PIN first" });
    }

    const publicToken = req.params.token;
    const link = await UploadLink.findByPk(session.linkId);
    if (!link || link.publicToken !== publicToken) {
      return res.status(401).json({ message: "Admin session is invalid" });
    }
    if (!link.isActive) {
      return res.status(410).json({ message: "This upload link is revoked" });
    }
    if (session.courseId !== link.courseId) {
      return res.status(401).json({ message: "Admin session mismatch" });
    }

    req.uploadSession = session;
    req.uploadLink = link;
    next();
  } catch (error) {
    console.error("[upload-link] admin session middleware:", error);
    res.status(500).json({ message: "Could not validate admin session" });
  }
};
