import sequelize from "../config/database.js";
import { DataTypes } from "sequelize";

const Course = sequelize.define("Course", {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
    allowNull: false,
  },
  originalName: DataTypes.STRING,
  cleanedName: DataTypes.STRING,
  directory: DataTypes.STRING,
  description: DataTypes.TEXT,
  photo: DataTypes.STRING,
  duration: DataTypes.FLOAT,
  visibility: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "open",
  },
  ownerUserId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  completionThreshold: {
    type: DataTypes.FLOAT,
    allowNull: false,
    defaultValue: 0.95,
  },
});

export default Course;
