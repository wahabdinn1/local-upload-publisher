-- AlterTable: YouTube Analytics extended metrics (nullable; populated when yt-analytics scope is granted)
ALTER TABLE "PostMetricSnapshot" ADD COLUMN "impressions" INTEGER;
ALTER TABLE "PostMetricSnapshot" ADD COLUMN "ctr" REAL;
ALTER TABLE "PostMetricSnapshot" ADD COLUMN "avgViewDurationSec" REAL;
ALTER TABLE "PostMetricSnapshot" ADD COLUMN "avgViewPercentage" REAL;
ALTER TABLE "PostMetricSnapshot" ADD COLUMN "estimatedMinutesWatched" REAL;
