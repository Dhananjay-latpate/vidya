import { Router } from "express";
import { isAuthenticated } from "../middleware/owner.js";
import {
  Course,
  CourseProgress,
  Instructor,
  Lecture,
  TrackingSystem,
  Announcement,
} from "../models/index.js";
import { listVisibleCourseIds } from "../services/entitlement.js";
const router = Router();
const getUserData = async (user, featuredCourseId) => {
  const userId = user.id;
  try {
    const visibleCourseIds = await listVisibleCourseIds(user);
    if (!visibleCourseIds.length) {
      return {
        continueWatching: [],
        categoryWatchTime: {},
        featuredCourse: null,
        latestCourse: [],
        announcements: [],
      };
    }
    const courseWhere = { id: visibleCourseIds };

    const [lastWatched, watchTime, featuredCourse, latestCourse, announcements] =
      await Promise.all([
        CourseProgress.findAll({
          where: { UserId: userId, hasCompleted: false, CourseId: visibleCourseIds },
          include: [
            {
              model: Lecture,
              as: "lecture",
              attributes: ["cleanedName"],
            },
            {
              model: Course,
              as: "course",
              attributes: ["cleanedName", "id", "photo"],
              where: courseWhere,
            },
          ],
          order: [["updatedAt", "DESC"]],
        }),
        TrackingSystem.getCategoryWatchTime(userId),
        featuredCourseId && visibleCourseIds.includes(featuredCourseId)
          ? Course.findByPk(featuredCourseId, {
              attributes: ["id", "cleanedName", "photo"],
              include: [
                {
                  model: Instructor,
                  as: "instructors",
                  attributes: ["id", "name"],
                },
              ],
            })
          : Promise.resolve(null),
        Course.findAll({
          where: courseWhere,
          order: [["createdAt", "DESC"]],
          limit: 10,
          attributes: ["id", "cleanedName", "photo", "createdAt"],
          include: [
            {
              model: Instructor,
              as: "instructors",
            },
          ],
        }),
        Announcement.findAll({
          where: { CourseId: visibleCourseIds },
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
          limit: 8,
        }),
      ]);

    return {
      continueWatching: lastWatched || [],
      categoryWatchTime: watchTime || {},
      featuredCourse: featuredCourse || null,
      latestCourse: latestCourse || [],
      announcements: announcements || [],
    };
  } catch (error) {
    console.error("Error fetching home data:", error);
    throw new Error("Failed to fetch home data");
  }
};
router.get("/", isAuthenticated, async (req, res) => {
  try {
    const homeData = await getUserData(req.user, req.user.featuredCourse);
    res.json(homeData);
  } catch (error) {
    console.error(error);
  }
});

export default router;
