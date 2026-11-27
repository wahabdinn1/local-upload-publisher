import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  walInitialized?: boolean;
};

function resolveSqliteFilePath(databaseUrl: string): string {
  const raw = databaseUrl.replace(/^file:/, "");
  return path.isAbsolute(raw) ? raw : path.resolve(/*turbopackIgnore: true*/ process.cwd(), raw);
}

function ensureDatabaseDirectoryAndWal(databaseUrl: string) {
  if (globalForPrisma.walInitialized) return;
  const filePath = resolveSqliteFilePath(databaseUrl);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
  } finally {
    db.close();
  }
  globalForPrisma.walInitialized = true;
}

function createPrismaClient(): PrismaClient {
  const url = process.env.DATABASE_URL || "file:./data/social-publisher.db";
  ensureDatabaseDirectoryAndWal(url);
  const adapter = new PrismaBetterSqlite3({ url });
  return new PrismaClient({ adapter });
}

function hasCurrentModels(client: PrismaClient | undefined): client is PrismaClient {
  return Boolean(client && "postMetricSnapshot" in client);
}

export const prisma = hasCurrentModels(globalForPrisma.prisma)
  ? globalForPrisma.prisma
  : createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
