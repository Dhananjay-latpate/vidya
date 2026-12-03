import { Sequelize } from "sequelize";
import { DB_PATH } from "./path.js";

const trimEnv = (value) => (value == null ? "" : String(value).trim());

export const resolveDatabaseConfig = () => {
  const url = trimEnv(process.env.DATABASE_URL);
  if (url && /^postgres(ql)?:\/\//i.test(url)) {
    const poolMax = Number(process.env.DATABASE_POOL_MAX || 10);
    let ssl = false;
    if (process.env.DATABASE_SSL === "false") {
      ssl = false;
    } else if (
      process.env.DATABASE_SSL === "true" ||
      /sslmode=require/i.test(url) ||
      (process.env.NODE_ENV === "production" && !url.includes(".railway.internal"))
    ) {
      ssl = { require: true, rejectUnauthorized: false };
    }
    return {
      dialect: "postgres",
      url,
      pool: {
        max: poolMax,
        min: 0,
        acquire: 30000,
        idle: 10000,
      },
      ssl,
    };
  }
  return {
    dialect: "sqlite",
    storage: process.env.SQLITE_PATH || DB_PATH,
  };
};

export const buildSequelize = (config) => {
  if (config.dialect === "postgres") {
    return new Sequelize(config.url, {
      dialect: "postgres",
      logging: false,
      pool: config.pool,
      dialectOptions: config.ssl ? { ssl: config.ssl } : {},
    });
  }
  return new Sequelize({
    dialect: "sqlite",
    storage: config.storage,
    retry: {
      match: [/SQLITE_BUSY/],
      max: 5,
      backoffBase: 200,
    },
    logging: false,
  });
};

const sequelize = buildSequelize(resolveDatabaseConfig());
export default sequelize;

export const databaseDialect = () => resolveDatabaseConfig().dialect;