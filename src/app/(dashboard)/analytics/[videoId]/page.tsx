import { notFound } from "next/navigation";
import { VideoAnalyticsDetailClient } from "@/features/analytics/video-analytics-detail-client";
import {
  readMetadataChangelog,
  resolveKitExperimentLabels,
} from "@/features/history/metadata-sync";
import { prisma } from "@/lib/prisma";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import {
  ANALYTICS_PLATFORMS,
  type AnalyticsJobInput,
  type AnalyticsPlatform,
  toJakartaDateKey,
} from "@/server/analytics/metrics";

export const dynamic = "force-dynamic";

export type VideoExperimentEvent = {
  id: string;
  jobId: string;
  platform: AnalyticsPlatform;
  dateKey: string;
  updatedAtIso: string;
  source: "manual" | "kit_sync";
  fields: Array<"title" | "caption" | "tags" | "thumbnail">;
  titleVariantLabel: string | null;
  thumbnailVariantLabel: string | null;
  beforeTitle: string | null;
  afterTitle: string | null;
  beforeThumbnailLabel: string | null;
  viewsAtChange: number | null;
  viewsAfterDelta: number | null;
};

export type VideoDetailPlatformJob = {
  jobId: string;
  platform: AnalyticsPlatform;
  status: string;
  accountName: string | null;
  title: string | null;
  caption: string;
  pinnedComment: string | null;
  commentStatus: string | null;
  commentError: string | null;
  publishedUrl: string | null;
  scheduledAtIso: string;
  updatedAtIso: string;
  snapshots: Array<{
    dateKey: string;
    views: number;
    likes: number;
    comments: number;
    shares: number;
    saves: number;
    reach: number;
    impressions?: number | null;
    ctr?: number | null;
    avgViewDurationSec?: number | null;
    avgViewPercentage?: number | null;
    estimatedMinutesWatched?: number | null;
  }>;
};

function readCommentMeta(platformOptionsJson: string): {
  commentStatus: string | null;
  commentError: string | null;
} {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as {
      commentStatus?: string;
      commentError?: string;
    };
    return {
      commentStatus: parsed.commentStatus ?? null,
      commentError: parsed.commentError ?? null,
    };
  } catch {
    return { commentStatus: null, commentError: null };
  }
}

export default async function VideoAnalyticsDetailPage({
  params,
}: {
  params: Promise<{ videoId: string }>;
}) {
  const { videoId } = await params;

  const [video, lastSyncSetting] = await Promise.all([
    prisma.video.findUnique({
      where: { id: videoId },
      include: {
        jobs: {
          where: {
            platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] },
            status: { not: "CANCELLED" },
          },
          orderBy: { scheduledAtUtc: "asc" },
          include: {
            account: { select: { displayName: true } },
            metricSnapshots: { orderBy: { dateKey: "asc" } },
          },
        },
      },
    }),
    prisma.appSetting.findUnique({ where: { key: "analytics.lastSyncedAt" } }),
  ]);

  if (!video) {
    notFound();
  }

  const publishedTitle =
    video.jobs.find((j) => j.status === "PUBLISHED" && j.title)?.title ?? null;
  const displayTitle = resolveVideoDisplayTitle({
    jobTitle: publishedTitle,
    metadataJson: video.importedKitJson,
    sourceProjectSlug: video.sourceProjectSlug,
    originalName: video.originalName,
  });

  const analyticsInputs: AnalyticsJobInput[] = video.jobs
    .filter((j) => j.status === "PUBLISHED")
    .map((job) => ({
      jobId: job.id,
      videoId: video.id,
      videoLabel: video.sourceProjectSlug || video.originalName,
      videoTitle: job.title || displayTitle,
      thumbnail9x16Path: video.thumbnail9x16Path,
      durationMs: video.durationMs,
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
        impressions: snap.impressions ?? null,
        ctr: snap.ctr ?? null,
        avgViewDurationSec: snap.avgViewDurationSec ?? null,
        avgViewPercentage: snap.avgViewPercentage ?? null,
        estimatedMinutesWatched: snap.estimatedMinutesWatched ?? null,
      })),
    }));

  const platformJobs: VideoDetailPlatformJob[] = video.jobs.map((job) => {
    const commentMeta = readCommentMeta(job.platformOptionsJson);
    return {
      jobId: job.id,
      platform: job.platform as AnalyticsPlatform,
      status: job.status,
      accountName: job.account?.displayName ?? null,
      title: job.title,
      caption: job.caption,
      pinnedComment: job.pinnedComment,
      commentStatus: commentMeta.commentStatus,
      commentError: commentMeta.commentError,
      publishedUrl: job.publishedUrl,
      scheduledAtIso: job.scheduledAtUtc.toISOString(),
      updatedAtIso: job.updatedAt.toISOString(),
      snapshots: job.metricSnapshots.map((snap) => ({
        dateKey: snap.dateKey,
        views: snap.views,
        likes: snap.likes,
        comments: snap.comments,
        shares: snap.shares,
        saves: snap.saves,
        reach: snap.reach,
        impressions: snap.impressions ?? null,
        ctr: snap.ctr ?? null,
        avgViewDurationSec: snap.avgViewDurationSec ?? null,
        avgViewPercentage: snap.avgViewPercentage ?? null,
        estimatedMinutesWatched: snap.estimatedMinutesWatched ?? null,
      })),
    };
  });

  const experimentEvents: VideoExperimentEvent[] = [];
  for (const job of video.jobs) {
    const changelog = readMetadataChangelog(job.platformOptionsJson);
    const sortedSnaps = [...job.metricSnapshots].sort((a, b) =>
      a.dateKey.localeCompare(b.dateKey)
    );
    const latestSnap = sortedSnaps[sortedSnaps.length - 1] ?? null;

    for (let idx = 0; idx < changelog.length; idx++) {
      const entry = changelog[idx];
      const changedTracked = entry.fields.some(
        (f) => f === "title" || f === "thumbnail" || f === "caption" || f === "tags"
      );
      if (!changedTracked) continue;

      const updatedDate = new Date(entry.updatedAt);
      if (Number.isNaN(updatedDate.getTime())) continue;
      const dateKey = toJakartaDateKey(updatedDate);
      const inferredAfter = resolveKitExperimentLabels(video.importedKitJson, {
        title: entry.after.title,
      });

      let baselineSnap: (typeof sortedSnaps)[number] | null = null;
      for (const snap of sortedSnaps) {
        if (snap.dateKey <= dateKey) {
          baselineSnap = snap;
        } else {
          break;
        }
      }
      const viewsAtChange = baselineSnap ? baselineSnap.views : null;
      const viewsAfterDelta =
        baselineSnap && latestSnap && latestSnap.dateKey > baselineSnap.dateKey
          ? latestSnap.views - baselineSnap.views
          : null;

      experimentEvents.push({
        id: `${job.id}:${entry.updatedAt}:${idx}`,
        jobId: job.id,
        platform: job.platform as AnalyticsPlatform,
        dateKey,
        updatedAtIso: entry.updatedAt,
        source: entry.source,
        fields: entry.fields,
        titleVariantLabel: entry.titleVariantLabel ?? inferredAfter.titleVariantLabel,
        thumbnailVariantLabel:
          entry.thumbnailVariantLabel ?? entry.after.thumbnailLabel ?? null,
        beforeTitle: entry.before.title,
        afterTitle: entry.after.title,
        beforeThumbnailLabel: entry.before.thumbnailLabel ?? null,
        viewsAtChange,
        viewsAfterDelta,
      });
    }
  }
  experimentEvents.sort((a, b) => a.updatedAtIso.localeCompare(b.updatedAtIso));

  const coveredPlatforms = new Set(
    video.jobs
      .filter((j) => j.status === "PUBLISHED" || j.status === "PLATFORM_SCHEDULED")
      .map((j) => j.platform)
  );
  const missingPlatforms = ANALYTICS_PLATFORMS.filter((p) => !coveredPlatforms.has(p));

  return (
    <VideoAnalyticsDetailClient
      video={{
        id: video.id,
        title: displayTitle,
        label: video.sourceProjectSlug || video.originalName,
        originalName: video.originalName,
        storagePath: video.storagePath,
        thumbnail9x16Path: video.thumbnail9x16Path,
        thumbnail16x9Path: video.thumbnail16x9Path,
        durationMs: video.durationMs,
        width: video.width,
        height: video.height,
        fps: video.fps,
        sizeBytes: video.sizeBytes,
        createdAtIso: video.createdAt.toISOString(),
      }}
      analyticsJobs={analyticsInputs}
      platformJobs={platformJobs}
      experimentEvents={experimentEvents}
      missingPlatforms={missingPlatforms}
      lastSyncedAt={lastSyncSetting?.value ?? null}
    />
  );
}
