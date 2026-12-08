import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

const Lecture = sequelize.define("Lecture", {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
    allowNull: false,
  },
  originalName: DataTypes.STRING,
  cleanedName: DataTypes.STRING,
  order: DataTypes.FLOAT,
  type: DataTypes.STRING,
  path: DataTypes.STRING,
  content: DataTypes.JSON,
  subtitles: DataTypes.JSON,
  duration: DataTypes.FLOAT,
  publishStatus: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "published",
  },
  mediaStatus: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "ready",
  },
  storageProvider: DataTypes.STRING,
  objectKey: DataTypes.STRING,
  hlsManifestKey: DataTypes.STRING,
  qualityMetadata: DataTypes.JSON,
  scheduledAt: DataTypes.DATE,
  processingError: DataTypes.TEXT,
  mediaClaimToken: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  mediaClaimedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
});

export default Lecture;
