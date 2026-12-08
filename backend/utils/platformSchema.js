import { DataTypes } from "sequelize";

const addColumnIfMissing = async (queryInterface, table, column, definition) => {
  const description = await queryInterface.describeTable(table);
  if (description[column]) return;
  await queryInterface.addColumn(table, column, definition);
  console.log(`Added ${table}.${column}`);
};

const resolveTable = (tables, expected) =>
  tables.find(
    (table) =>
      String(table?.tableName || table).toLowerCase() === expected.toLowerCase(),
  );

export const ensurePlatformSchema = async (sequelize) => {
  const queryInterface = sequelize.getQueryInterface();

  try {
    const tables = await queryInterface.showAllTables();

    const coursesTable = resolveTable(tables, "courses");
    if (coursesTable) {
      await addColumnIfMissing(queryInterface, coursesTable, "visibility", {
        type: DataTypes.STRING,
        defaultValue: "open",
      });
      await addColumnIfMissing(queryInterface, coursesTable, "ownerUserId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      await addColumnIfMissing(
        queryInterface,
        coursesTable,
        "completionThreshold",
        {
          type: DataTypes.FLOAT,
          defaultValue: 0.95,
        },
      );
    }

    const lecturesTable = resolveTable(tables, "lectures");
    if (lecturesTable) {
      await addColumnIfMissing(queryInterface, lecturesTable, "publishStatus", {
        type: DataTypes.STRING,
        defaultValue: "published",
      });
      await addColumnIfMissing(queryInterface, lecturesTable, "mediaStatus", {
        type: DataTypes.STRING,
        defaultValue: "ready",
      });
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "storageProvider",
        {
          type: DataTypes.STRING,
          allowNull: true,
        },
      );
      await addColumnIfMissing(queryInterface, lecturesTable, "objectKey", {
        type: DataTypes.STRING,
        allowNull: true,
      });
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "hlsManifestKey",
        {
          type: DataTypes.STRING,
          allowNull: true,
        },
      );
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "qualityMetadata",
        {
          type: DataTypes.JSON,
          allowNull: true,
        },
      );
      await addColumnIfMissing(queryInterface, lecturesTable, "scheduledAt", {
        type: DataTypes.DATE,
        allowNull: true,
      });
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "processingError",
        {
          type: DataTypes.TEXT,
          allowNull: true,
        },
      );
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "mediaClaimToken",
        {
          type: DataTypes.STRING,
          allowNull: true,
        },
      );
      await addColumnIfMissing(
        queryInterface,
        lecturesTable,
        "mediaClaimedAt",
        {
          type: DataTypes.DATE,
          allowNull: true,
        },
      );
      try {
        await queryInterface.addIndex(lecturesTable, ["mediaStatus"], {
          name: "lectures_media_status_idx",
        });
      } catch {
        // Index may already exist
      }
    }

    const lectureProgressTable = resolveTable(tables, "lectureprogresses");
    if (lectureProgressTable) {
      await addColumnIfMissing(
        queryInterface,
        lectureProgressTable,
        "lastWatchAt",
        {
          type: DataTypes.DATE,
          allowNull: true,
        },
      );
    }
  } catch (error) {
    console.error("Failed platform schema migration:", error);
  }
};