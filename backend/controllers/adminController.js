import { Course, CourseFolder, User } from "../models/index.js";
const ALLOWED_ROLES = new Set(["user", "teacher", "admin"]);

const createUser = async (req, res) => {
  const { username, password, role: requestedRole } = req.body;
  const role = ALLOWED_ROLES.has(requestedRole) ? requestedRole : "user";
  try {
    const user = await User.create({ username, password, role });
    res.status(200).send("user created successfully");
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal server error");
  }
};
const updateUser = async (req, res) => {
  const userId = req.body.id;
  const { username, password, role: requestedRole } = req.body;
  const updateData = {};

  if (username !== undefined) {
    updateData.username = username;
  }

  if (password !== undefined) {
    updateData.password = password;
  }

  if (requestedRole !== undefined && ALLOWED_ROLES.has(requestedRole)) {
    updateData.role = requestedRole;
  }
  try {
    const user = await User.findByPk(userId);
    await user.update(updateData);
    res.status(200).send("Successfully updated the user");
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal server error");
  }
};
const promoteUser = async (req, res) => {
  const { userId } = req.body;
  try {
    const user = await User.findByPk(userId);
    await user.update({ role: "admin" });
    res.status(200).send("successfully promoted user to admin");
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal server error");
  }
};
const removeUser = async (req, res) => {
  const { userId } = req.body;
  try {
    const user = await User.findByPk(userId);
    await user.destroy();
    res.status(200).send("successfully removed user");
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal server error");
  }
};
const listUsersPaginated = async (req, res) => {
  const page = Math.max(1, parseInt(String(req.query.page), 10) || 1);
  const limit = Math.min(
    50,
    Math.max(5, parseInt(String(req.query.limit), 10) || 15),
  );
  const offset = (page - 1) * limit;

  try {
    const { count, rows } = await User.findAndCountAll({
      attributes: ["id", "username", "role"],
      order: [["username", "ASC"]],
      limit,
      offset,
    });
    res.status(200).json({
      users: rows,
      total: count,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(count / limit)),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  }
};

const getAdminData = async (req, res) => {
  try {
    const [users, folders, courses] = await Promise.all([
      User.findAll({
        attributes: ["id", "username", "role"],
      }),
      CourseFolder.findAll(),
      Course.findAll({
        attributes: ["id", "cleanedName", "visibility"],
        order: [["cleanedName", "ASC"]],
      }),
    ]);

    res.status(200).json({ users, folders, courses });
  } catch (error) {
    console.error(error);
    res.status(500).send("Internal server error");
  }
};
export {
  createUser,
  getAdminData,
  listUsersPaginated,
  updateUser,
  promoteUser,
  removeUser,
};
