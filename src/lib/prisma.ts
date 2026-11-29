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
  const filePath = resolveSqliteFilePath(databaseUrl);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  try {
    db.pragma("journal_mode = WAL");
  } finally {
    db.close();
  }
}

export function createPrismaClientForUrl(url: string): PrismaClient {
  ensureDatabaseDirectoryAndWal(url);
  const baseAdapter = new PrismaBetterSqlite3({ url, timeout: 5000 });
  const adapter = {
    provider: "sqlite" as const,
    adapterName: baseAdapter.adapterName,
    async connect() {
      const conn = await baseAdapter.connect();
      await conn.executeRaw({ sql: "PRAGMA foreign_keys = ON", args: [], argTypes: [] });
      return conn;
    },
    async connectToShadowDb() {
      const conn = await baseAdapter.connectToShadowDb();
      await conn.executeRaw({ sql: "PRAGMA foreign_keys = ON", args: [], argTypes: [] });
      return conn;
    },
  };
  return new PrismaClient({ adapter });
}

function createPrismaClient(): PrismaClient {
  const url = process.env.DATABASE_URL || "file:./data/social-publisher.db";
  if (!globalForPrisma.walInitialized) {
    globalForPrisma.walInitialized = true;
  }
  return createPrismaClientForUrl(url);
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
