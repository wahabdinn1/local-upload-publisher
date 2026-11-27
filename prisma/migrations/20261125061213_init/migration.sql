-- CreateTable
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
    "checksumSha256" TEXT NOT NULL,
    "importedKitJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ConnectedAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "platform" TEXT NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "linkedPageId" TEXT,
    "displayName" TEXT NOT NULL,
    "tokenCiphertext" TEXT NOT NULL,
    "refreshTokenCiphertext" TEXT,
    "expiresAt" DATETIME,
    "scopes" TEXT NOT NULL,
    "capabilitiesJson" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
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
    "platformOptionsJson" TEXT NOT NULL DEFAULT '{}',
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
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PublishJob_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublishJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ConnectedAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "durationMs" INTEGER,
    "requestId" TEXT,
    "sanitizedResponse" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "PublishJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WorkerHeartbeat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "currentJobId" TEXT,
    "processedCount" INTEGER NOT NULL DEFAULT 0,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "Video_sourceProjectSlug_key" ON "Video"("sourceProjectSlug");

-- CreateIndex
CREATE UNIQUE INDEX "Video_storedName_key" ON "Video"("storedName");

-- CreateIndex
CREATE UNIQUE INDEX "Video_checksumSha256_key" ON "Video"("checksumSha256");

-- CreateIndex
CREATE INDEX "Video_createdAt_idx" ON "Video"("createdAt");

-- CreateIndex
CREATE INDEX "ConnectedAccount_platform_status_idx" ON "ConnectedAccount"("platform", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectedAccount_platform_platformAccountId_key" ON "ConnectedAccount"("platform", "platformAccountId");

-- CreateIndex
CREATE INDEX "PublishJob_status_scheduledAtUtc_idx" ON "PublishJob"("status", "scheduledAtUtc");

-- CreateIndex
CREATE INDEX "PublishJob_accountId_scheduledAtUtc_idx" ON "PublishJob"("accountId", "scheduledAtUtc");

-- CreateIndex
CREATE INDEX "PublishJob_batchId_idx" ON "PublishJob"("batchId");

-- CreateIndex
CREATE INDEX "PublishJob_platform_status_idx" ON "PublishJob"("platform", "status");

-- CreateIndex
CREATE INDEX "PublishAttempt_jobId_createdAt_idx" ON "PublishAttempt"("jobId", "createdAt");
