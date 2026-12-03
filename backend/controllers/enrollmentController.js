import { Enrollment, User, Course } from "../models/index.js";

export const listMyEnrollments = async (req, res) => {
  try {
    const rows = await Enrollment.findAll({
      where: { UserId: req.user.id, status: "active" },
      include: [
        {
          model: Course,
          as: "course",
          attributes: ["id", "cleanedName", "photo", "visibility"],
        },
      ],
      order: [["enrolledAt", "DESC"]],
    });
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to load enrollments" });
  }
};

export const enrollUser = async (req, res) => {
  const { userId, courseId } = req.body;
  if (!userId || !courseId) {
    return res.status(400).json({ message: "userId and courseId are required" });
  }

  try {
    const [user, course] = await Promise.all([
      User.findByPk(userId),
      Course.findByPk(courseId),
    ]);
    if (!user || !course) {
      return res.status(404).json({ message: "User or course not found" });
    }

    const [enrollment, created] = await Enrollment.findOrCreate({
      where: { UserId: userId, CourseId: courseId },
      defaults: { status: "active", enrolledAt: new Date() },
    });

    if (!created && enrollment.status !== "active") {
      await enrollment.update({ status: "active", enrolledAt: new Date() });
    }

    res.status(created ? 201 : 200).json({
      message: created ? "Enrolled" : "Enrollment updated",
      enrollment,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to enroll user" });
  }
};

export const revokeEnrollment = async (req, res) => {
  const { userId, courseId } = req.body;
  if (!userId || !courseId) {
    return res.status(400).json({ message: "userId and courseId are required" });
  }

  try {
    const enrollment = await Enrollment.findOne({
      where: { UserId: userId, CourseId: courseId },
    });
    if (!enrollment) {
      return res.status(404).json({ message: "Enrollment not found" });
    }
    await enrollment.update({ status: "revoked" });
    res.json({ message: "Enrollment revoked" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to revoke enrollment" });
  }
};