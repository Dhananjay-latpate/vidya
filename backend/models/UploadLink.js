import sequelize from "../config/database.js";
import { DataTypes } from "sequelize";

const UploadLink = sequelize.define("UploadLink", {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
    allowNull: false,
  },
  /** Public URL slug — not the PIN. */
  publicToken: {
    type: DataTypes.STRING(64),
    allowNull: false,
    unique: true,
  },
  /** Human label shown to teachers, e.g. "Economics Batch". */
  batchLabel: {
    type: DataTypes.STRING(160),
    allowNull: false,
  },
  pinHash: {
    type: DataTypes.STRING(128),
    allowNull: false,
  },
  pinSalt: {
    type: DataTypes.STRING(64),
    allowNull: false,
  },
  courseId: {
    type: DataTypes.UUID,
    allowNull: false,
  },
  sectionId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  createdByUserId: {
    type: DataTypes.UUID,
    allowNull: false,
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
  expiresAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  maxUploads: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  uploadCount: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  failedPinAttempts: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  lockedUntil: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  lastUsedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
});

export default UploadLink;
