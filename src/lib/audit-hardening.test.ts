import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { fetchWithTimeout, isValidPublicMediaBaseUrl } from "./http";
import { createPrismaClientForUrl } from "./prisma";
import { safeJsonParse } from "./utils";
import { facebookAdapter } from "../server/platforms/facebook";
import { instagramAdapter } from "../server/platforms/instagram";
import { PlatformApiError } from "../server/publishing/retry";

test("isValidPublicMediaBaseUrl allows empty and public HTTPS URLs, rejects private/local/non-HTTPS", () => {
  assert.equal(isValidPublicMediaBaseUrl(""), true);
  assert.equal(isValidPublicMediaBaseUrl("   "), true);
  assert.equal(isValidPublicMediaBaseUrl("https://media.example.com"), true);
  assert.equal(
    isValidPublicMediaBaseUrl("https://sample-tunnel.trycloudflare.com"),
    true
  );

  assert.equal(isValidPublicMediaBaseUrl("http://media.example.com"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://localhost:3000"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://127.0.0.1:4190"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://192.168.1.10"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://10.0.0.5"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://169.254.169.254"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://[::1]"), false);
  assert.equal(isValidPublicMediaBaseUrl("https://user:pass@media.example.com"), false);
  assert.equal(isValidPublicMediaBaseUrl("file:///etc/passwd"), false);
  assert.equal(isValidPublicMediaBaseUrl("not-a-url"), false);
});

test("safeJsonParse returns parsed value or null without throwing", () => {
  assert.deepEqual(safeJsonParse<{ a: number }>('{"a":1}'), { a: 1 });
  assert.equal(safeJsonParse("{bad-json"), null);
  assert.equal(safeJsonParse(null), null);
  assert.equal(safeJsonParse(""), null);
});

test("fetchWithTimeout aborts stalled requests after timeoutMs", async () => {
  const hangingFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason ?? new Error("aborted"));
      });
    });

  await assert.rejects(
    () => fetchWithTimeout("https://example.test/hang", undefined, 40, hangingFetch),
    (err: unknown) => err instanceof Error
  );
});

test("facebookAdapter and instagramAdapter throw non-retryable PlatformApiError on missing account", async () => {
  const baseInput = {
    jobId: "job-1",
    videoId: "vid-1",
    filePath: "nonexistent.mp4",
    sizeBytes: 1024,
    durationMs: 30_000,
    width: 1080,
    height: 1920,
    title: "Test",
    caption: "Short caption",
    scheduledAt: new Date(Date.now() + 60 * 60 * 1000),
    timezone: "Asia/Jakarta",
    privacy: "PUBLIC" as const,
    platformOptions: {},
    accountId: null,
  };

  await assert.rejects(
    () => facebookAdapter.publishOrSchedule(baseInput),
    (err: unknown) =>
      err instanceof PlatformApiError &&
      err.code === "NO_CONNECTED_ACCOUNT" &&
      err.retryable === false
  );

  await assert.rejects(
    () => instagramAdapter.publishOrSchedule(baseInput),
    (err: unknown) =>
      err instanceof PlatformApiError &&
      err.code === "NO_CONNECTED_ACCOUNT" &&
      err.retryable === false
  );
});

test("createPrismaClientForUrl enforces PRAGMA foreign_keys = ON and cascades Video deletion to PublishJob", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsp-fk-test-"));
  const dbPath = path.join(tmpDir, "test.db");

  // Seed minimal Video + PublishJob tables with ON DELETE CASCADE
  const seed = new Database(dbPath);
  seed.exec(`
    CREATE TABLE "Video" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sourceProjectSlug" TEXT,
      "originalName" TEXT NOT NULL,
      "storedName" TEXT NOT NULL,
      "storagePath" TEXT NOT NULL,
      "thumbnail16x9Path" TEXT,
      "thumbnail9x16Path" TEXT,
      "subtitlePath" TEXT,
      "mimeType" TEXT NOT NULL,
      "sizeBytes" INTEGER NOT NULL,
      "durationMs" INTEGER,
      "width" INTEGER,
      "height" INTEGER,
      "fps" REAL,
      "videoCodec" TEXT,
      "audioCodec" TEXT,
      "checksumSha256" TEXT NOT NULL UNIQUE,
      "importedKitJson" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE "PublishJob" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "batchId" TEXT,
      "videoId" TEXT NOT NULL,
      "derivativePath" TEXT,
      "accountId" TEXT,
      "platform" TEXT NOT NULL,
      "title" TEXT,
      "caption" TEXT NOT NULL,
      "hashtags" TEXT,
      "attributionText" TEXT,
      "pinnedComment" TEXT,
      "privacy" TEXT NOT NULL DEFAULT 'PUBLIC',
      "platformOptionsJson" TEXT,
      "scheduledAtUtc" DATETIME NOT NULL,
      "timezone" TEXT NOT NULL DEFAULT 'Asia/Jakarta',
      "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
      "remoteContainerId" TEXT,
      "remotePostId" TEXT,
      "publishedUrl" TEXT,
      "attemptCount" INTEGER NOT NULL DEFAULT 0,
      "nextRetryAt" DATETIME,
      "lockedAt" DATETIME,
      "lockedUntil" DATETIME,
      "lastErrorCode" TEXT,
      "lastErrorMessage" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PublishJob_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  seed.close();

  const client = createPrismaClientForUrl(`file:${dbPath}`);
  try {
    const pragmaRows = await client.$queryRawUnsafe<Array<{ foreign_keys: bigint | number }>>(
      "PRAGMA foreign_keys"
    );
    assert.equal(Number(pragmaRows[0]?.foreign_keys), 1);

    const video = await client.video.create({
      data: {
        originalName: "demo.mp4",
        storedName: "demo.mp4",
        storagePath: "videos/demo.mp4",
        mimeType: "video/mp4",
        sizeBytes: 1024,
        checksumSha256: "abc123",
      },
    });

    await client.publishJob.create({
      data: {
        videoId: video.id,
        platform: "YOUTUBE",
        caption: "Hello world",
        scheduledAtUtc: new Date(),
      },
    });

    assert.equal(await client.publishJob.count({ where: { videoId: video.id } }), 1);

    await client.video.delete({ where: { id: video.id } });

    assert.equal(await client.publishJob.count({ where: { videoId: video.id } }), 0);
  } finally {
    await client.$disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
