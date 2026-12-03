import { Announcement, Course } from "../models/index.js";
import {
  assertCanViewCourse,
  canViewCourse,
  isCourseOwner,
} from "../services/entitlement.js";

export const feedAnnouncements = async (req, res) => {
  try {
    const courses = await Course.findAll({
      attributes: ["id", "visibility", "ownerUserId"],
    });
    const visible = [];
    for (const course of courses) {
      if (await canViewCourse(req.user, course)) {
        visible.push(course.id);
      }
    }

    if (!visible.length) {
      return res.json([]);
    }

    const rows = await Announcement.findAll({
      where: { CourseId: visible },
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName"],
        },
      ],
      order: [
        ["pinnedUntil", "DESC"],
        ["createdAt", "DESC"],
      ],
      limit: 50,
    });

    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to load announcements" });
  }
};

export const createCourseAnnouncement = async (req, res) => {
  const { courseId } = req.params;
  const title = String(req.body?.title || "").trim();
  const body = String(req.body?.body || "").trim();
  const pinnedUntil = req.body?.pinnedUntil || null;

  if (!title || !body) {
    return res.status(400).json({ message: "title and body are required" });
  }

  try {
    const course = await Course.findByPk(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }

    const allowed =
      req.user.role === "admin" || isCourseOwner(req.user, course);
    if (!allowed) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const row = await Announcement.create({
      CourseId: courseId,
      authorUserId: req.user.id,
      title,
      body,
      pinnedUntil: pinnedUntil ? new Date(pinnedUntil) : null,
    });

    res.status(201).json(row);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to create announcement" });
  }
};

export const listCourseAnnouncements = async (req, res) => {
  try {
    await assertCanViewCourse(req.user, req.params.courseId);
    const rows = await Announcement.findAll({
      where: { CourseId: req.params.courseId },
      order: [
        ["pinnedUntil", "DESC"],
        ["createdAt", "DESC"],
      ],
    });
    res.json(rows);
  } catch (error) {
    const status = error.status || 500;
    console.error(error);
    res.status(status).json({ message: error.message || "Failed" });
  }
};