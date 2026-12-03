import { QueryTypes } from "sequelize";
import {
  User,
  Server,
  Category,
  Instructor,
  CourseFolder,
  Course,
  Section,
  Lecture,
  PathFile,
  TagsAndBookmark,
  LectureProgress,
  CourseProgress,
  DailyWatch,
  Enrollment,
  Announcement,
  TrackingSystem,
} from "../models/index.js";

export const CATALOG_MODELS = [
  User,
  Server,
  Category,
  Instructor,
  CourseFolder,
  Course,
  Section,
  Lecture,
  PathFile,
  TagsAndBookmark,
  LectureProgress,
  CourseProgress,
  DailyWatch,
  Enrollment,
  Announcement,
  TrackingSystem,
];

export const TABLE_SESSIONS = "Sessions";

export const countOnSequelize = async (sequelize, dialect) => {
  const rows = [];
  for (const Model of CATALOG_MODELS) {
    const table = Model.getTableName();
    let count = 0;
    if (dialect === "postgres") {
      count = await Model.count();
    } else {
      const result = await sequelize.query(
        `SELECT COUNT(*) AS c FROM "${table}"`,
        { type: QueryTypes.SELECT },
      );
      count = Number(result[0]?.c ?? 0);
    }
    rows.push({ table, count });
  }

  let sessions = 0;
  try {
    const result = await sequelize.query(
      `SELECT COUNT(*) AS c FROM "${TABLE_SESSIONS}"`,
      { type: QueryTypes.SELECT },
    );
    sessions = Number(result[0]?.c ?? 0);
  } catch {
    sessions = 0;
  }
  rows.push({ table: TABLE_SESSIONS, count: sessions });
  return rows;
};

export const sumCounts = (rows) =>
  rows.reduce((total, row) => total + row.count, 0);

export const formatCountTable = (rows) => {
  const width = Math.max(...rows.map((r) => r.table.length), 5);
  const lines = [`${"table".padEnd(width)}  count`, `${"-".repeat(width)}  -----`];
  for (const row of rows) {
    lines.push(`${row.table.padEnd(width)}  ${row.count}`);
  }
  return lines.join("\n");
};