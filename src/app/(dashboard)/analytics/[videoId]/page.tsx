import { notFound } from "next/navigation";
import { VideoAnalyticsDetailClient } from "@/features/analytics/video-analytics-detail-client";
import { prisma } from "@/lib/prisma";
import {
  ANALYTICS_PLATFORMS,
  type AnalyticsJobInput,
  type AnalyticsPlatform,
} from "@/server/analytics/metrics";

export const dynamic = "force-dynamic";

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

  let parsedTitle: string | null = null;
  if (video.importedKitJson) {
    try {
      const kit = JSON.parse(video.importedKitJson) as {
        titleVariants?: string[];
        projectTitle?: string;
      };
      parsedTitle = kit.titleVariants?.[0] || kit.projectTitle || null;
    } catch {
      // ignore malformed kit JSON
    }
  }

  const publishedTitle =
    video.jobs.find((j) => j.status === "PUBLISHED" && j.title)?.title ?? null;
  const displayTitle =
    publishedTitle || parsedTitle || video.sourceProjectSlug || video.originalName;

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
      })),
    };
  });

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
      missingPlatforms={missingPlatforms}
      lastSyncedAt={lastSyncSetting?.value ?? null}
    />
  );
}
