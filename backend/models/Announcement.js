import sequelize from "../config/database.js";
import { DataTypes } from "sequelize";

const Announcement = sequelize.define("Announcement", {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
    allowNull: false,
  },
  title: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  body: {
    type: DataTypes.TEXT,
    allowNull: false,
  },
  pinnedUntil: {
    type: DataTypes.DATE,
    allowNull: true,
  },
});

export default Announcement;