-- CreateTable
CREATE TABLE "PostMetricSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "shares" INTEGER NOT NULL DEFAULT 0,
    "saves" INTEGER NOT NULL DEFAULT 0,
    "reach" INTEGER NOT NULL DEFAULT 0,
    "syncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PostMetricSnapshot_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "PublishJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "PostMetricSnapshot_dateKey_idx" ON "PostMetricSnapshot"("dateKey");

-- CreateIndex
CREATE INDEX "PostMetricSnapshot_jobId_dateKey_idx" ON "PostMetricSnapshot"("jobId", "dateKey");

-- CreateIndex
CREATE UNIQUE INDEX "PostMetricSnapshot_jobId_dateKey_key" ON "PostMetricSnapshot"("jobId", "dateKey");
