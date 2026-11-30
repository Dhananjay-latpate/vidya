import { Server } from "../models/index.js";
import { getBrand } from "../config/brand.js";

const LEGACY_SERVER_NAMES = ["VIDYA"];

export async function findAppServer() {
  const { serverName } = getBrand();
  let server = await Server.findOne({ where: { name: serverName } });

  if (!server) {
    for (const legacyName of LEGACY_SERVER_NAMES) {
      const legacy = await Server.findOne({ where: { name: legacyName } });
      if (legacy) {
        await legacy.update({ name: serverName });
        server = legacy;
        break;
      }
    }
  }

  if (!server) {
    [server] = await Server.findOrCreate({
      where: { name: serverName },
      defaults: { name: serverName },
    });
  }

  return server;
}

export async function findAppServerOrThrow() {
  const server = await findAppServer();
  if (!server) {
    throw new Error("Application server record not found");
  }
  return server;
}