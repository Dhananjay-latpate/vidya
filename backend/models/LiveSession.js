import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

const LiveSession = sequelize.define(
  "LiveSession",
  {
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
    status: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "waiting",
    },
    scheduledStartAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    streamLiveInputId: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    streamVideoId: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    playbackProvider: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "stream",
    },
    hostUserId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    CourseId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    SectionId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    LectureId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
  },
  {
    indexes: [
      { fields: ["streamLiveInputId"] },
      { fields: ["LectureId"] },
      { fields: ["CourseId", "status"] },
      { fields: ["hostUserId", "status"] },
    ],
  },
);

export default LiveSession;
