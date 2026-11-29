import { AnalyticsClient } from "@/features/analytics/analytics-client";
import { prisma } from "@/lib/prisma";
import { loadPublishedAnalyticsJobs } from "@/server/analytics/sync";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const [initialJobs, settings] = await Promise.all([
    loadPublishedAnalyticsJobs(),
    prisma.appSetting.findMany({
      where: {
        key: { in: ["analytics.lastSyncedAt", "analytics.instagramInsightsLimited"] },
      },
    }),
  ]);

  const settingsMap = new Map(settings.map((s) => [s.key, s.value]));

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
