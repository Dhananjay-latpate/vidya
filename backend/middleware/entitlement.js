import { canPlayLecture } from "../services/entitlement.js";

export const requireLecturePlayback = async (req, res, next) => {
  try {
    const lectureId = req.params.LectureId || req.params.lectureId;
    if (!lectureId) {
      return res.status(400).send("Lecture id required");
    }
  await canPlayLecture(req.user, lectureId);
    next();
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) {
      console.error(error);
    }
    return res.status(status).send(error.message || "Forbidden");
  }
};