import { AnalyticsClient } from "@/features/analytics/analytics-client";
import { prisma } from "@/lib/prisma";
import type { AnalyticsJobInput, AnalyticsPlatform } from "@/server/analytics/metrics";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const [publishedJobs, settings] = await Promise.all([
    prisma.publishJob.findMany({
      where: {
        status: "PUBLISHED",
        platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM"] },
      },
      orderBy: { scheduledAtUtc: "desc" },
      include: {
        video: {
          select: {
            id: true,
            originalName: true,
            sourceProjectSlug: true,
            thumbnail9x16Path: true,
            durationMs: true,
          },
        },
        metricSnapshots: {
          orderBy: { dateKey: "asc" },
        },
      },
    }),
    prisma.appSetting.findMany({
      where: {
        key: { in: ["analytics.lastSyncedAt", "analytics.instagramInsightsLimited"] },
      },
    }),
  ]);

  const settingsMap = new Map(settings.map((s) => [s.key, s.value]));

  const initialJobs: AnalyticsJobInput[] = publishedJobs.map((job) => ({
    jobId: job.id,
    videoId: job.video.id,
    videoLabel: job.video.sourceProjectSlug || job.video.originalName,
    videoTitle: job.title || job.video.sourceProjectSlug || job.video.originalName,
    thumbnail9x16Path: job.video.thumbnail9x16Path,
    durationMs: job.video.durationMs,
    platform: job.platform as AnalyticsPlatform,
    publishedUrl: job.publishedUrl,
    publishedAtIso: job.scheduledAtUtc.toISOString(),
    snapshots: job.metricSnapshots.map((snap) => ({
      dateKey: snap.dateKey,
      views: snap.views,
      likes: snap.likes,
      comments: snap.comments,
      shares: snap.shares,
      saves: snap.saves,
      reach: snap.reach,
    })),
  }));

  return (
    <AnalyticsClient
      initialJobs={initialJobs}
      lastSyncedAt={settingsMap.get("analytics.lastSyncedAt") ?? null}
      instagramInsightsLimited={
        settingsMap.get("analytics.instagramInsightsLimited") === "true"
      }
    />
  );
}
