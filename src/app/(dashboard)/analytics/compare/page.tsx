import { VideoCompareClient } from "@/features/analytics/compare-client";
import { loadPublishedAnalyticsJobs } from "@/server/analytics/sync";

export const dynamic = "force-dynamic";

export default async function AnalyticsComparePage({
  searchParams,
}: {
  searchParams: Promise<{ videos?: string }>;
}) {
  const [initialJobs, params] = await Promise.all([
    loadPublishedAnalyticsJobs(),
    searchParams,
  ]);

  const preselectedIds = params.videos
    ? params.videos
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];

  return (
    <VideoCompareClient
      initialJobs={initialJobs}
      initialSelectedIds={preselectedIds}
    />
  );
}
