import { Course } from "../models/index.js";

const ALLOWED_VISIBILITY = new Set(["open", "enrolled_only", "hidden"]);

export const patchCourseSettings = async (req, res) => {
  const { courseId } = req.params;
  const updates = {};

  if (req.body?.visibility != null) {
    if (!ALLOWED_VISIBILITY.has(req.body.visibility)) {
      return res.status(400).json({ message: "Invalid visibility" });
    }
    updates.visibility = req.body.visibility;
  }

  if (req.body?.completionThreshold != null) {
    const value = Number(req.body.completionThreshold);
    if (!Number.isFinite(value) || value <= 0 || value > 1) {
      return res.status(400).json({ message: "Invalid completionThreshold" });
    }
    updates.completionThreshold = value;
  }

  if (!Object.keys(updates).length) {
    return res.status(400).json({ message: "No valid fields" });
  }

  try {
    const course = await Course.findByPk(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }
    await course.update(updates);
    res.json(course);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to update course" });
  }
};