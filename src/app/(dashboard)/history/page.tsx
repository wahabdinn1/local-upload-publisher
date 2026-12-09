import { HistoryClient, type HistoryJobItem } from "@/features/history/history-client";
import {
  extractKitDraftForPlatform,
  readMetadataChangelog,
  readMetadataUpdatedAt,
} from "@/features/history/metadata-sync";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { prisma } from "@/lib/prisma";
import { resolveEffectiveCalendarDate } from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";

export const dynamic = "force-dynamic";

function readTikTokModeBadge(
  platformOptionsJson: string,
  remotePostId: string | null
): { label: string; title: string } {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as { mode?: string };
    if (parsed.mode === "DIRECT_POST" || remotePostId?.startsWith("v_pub_file")) {
      return {
        label: "Direct Post (Private)",
        title:
          "Published directly to TikTok as Private (SELF_ONLY in Sandbox). Check the Profile Lock tab in the TikTok app.",
      };
    }
  } catch {
    // ignore malformed options
  }
  return {
    label: "Inbox Draft",
    title: "Sent to TikTok Inbox Drafts. Finish posting in the TikTok app.",
  };
}

function readCommentBadge(platformOptionsJson: string): {
  label: string;
  cls: string;
  muted?: boolean;
  title?: string;
} | null {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as {
      commentStatus?: string;
      commentError?: string;
    };
    if (parsed.commentStatus === "POSTED") {
      return { label: "Commented", cls: "pill-success" };
    }
    if (parsed.commentStatus === "SKIPPED") {
      return {
        label: "No auto-comment",
        cls: "",
        muted: true,
        title: parsed.commentError || "Auto-comment scope not enabled for this channel",
      };
    }
    if (parsed.commentStatus === "FAILED") {
      return {
        label: "Comment failed",
        cls: "pill-error",
        title: parsed.commentError,
      };
    }
  } catch {
    // ignore malformed options
  }
  return null;
}

function readFbStoryBadge(
  platformOptionsJson: string,
  jobStatus: string
): {
  label: string;
  cls: string;
  muted?: boolean;
  title?: string;
} | null {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as {
      autoPostFbStory?: boolean;
      fbStoryStatus?: string;
      fbStoryError?: string;
    };
    if (parsed.fbStoryStatus === "POSTED") {
      return {
        label: "FB Story",
        cls: "pill-success",
        title: "30s teaser posted to Facebook Story",
      };
    }
    if (parsed.fbStoryStatus === "SKIPPED") {
      return {
        label: "Story skipped",
        cls: "",
        muted: true,
        title: parsed.fbStoryError || "Facebook Story skipped",
      };
    }
    if (parsed.fbStoryStatus === "FAILED") {
      return {
        label: "Story failed",
        cls: "pill-error",
        title: parsed.fbStoryError,
      };
    }
    if (parsed.autoPostFbStory === true && jobStatus === "PUBLISHED") {
      return {
        label: "Story (+5m)",
        cls: "pill-info",
        title: "Scheduled to post 30s teaser to Facebook Story 5 minutes after live",
      };
    }
  } catch {
    // ignore malformed options
  }
  return null;
}

function readYouTubeTags(platformOptionsJson: string): string[] {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as { tags?: unknown };
    if (Array.isArray(parsed.tags)) {
      return parsed.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
    }
  } catch {
    // ignore malformed options
  }
  return [];
}

function readSelectedThumbnailPath(
  platformOptionsJson: string,
  video: {
    thumbnail16x9Path?: string | null;
    thumbnail9x16Path?: string | null;
    importedKitJson?: string | null;
  }
): string | null {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as { thumbnailPath?: unknown };
    return resolveAllowedThumbnailRelPath(video, parsed.thumbnailPath);
  } catch {
    return null;
  }
}

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const params = await searchParams;
  const initialSearch = typeof params.q === "string" ? params.q.trim() : "";
  const initialStatus =
    params.status === "PUBLISHED" ||
    params.status === "PLATFORM_SCHEDULED" ||
    params.status === "DRIFT" ||
    params.status === "FAILED" ||
    params.status === "CANCELLED"
      ? params.status
      : "ALL";
  const historyWhere = {
    status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED", "FAILED", "CANCELLED"] },
  };
  const [totalCount, jobs] = await Promise.all([
    prisma.publishJob.count({ where: historyWhere }),
    prisma.publishJob.findMany({
      where: historyWhere,
      orderBy: { updatedAt: "desc" },
      take: 300,
      include: {
        video: {
          select: {
            sourceProjectSlug: true,
            originalName: true,
            importedKitJson: true,
            durationMs: true,
            width: true,
            height: true,
            thumbnail16x9Path: true,
            thumbnail9x16Path: true,
            updatedAt: true,
          },
        },
      },
    }),
  ]);

  const serialized: HistoryJobItem[] = jobs.map((job) => {
    const displayTitle = resolveVideoDisplayTitle({
      jobTitle: job.title,
      metadataJson: job.video.importedKitJson,
      sourceProjectSlug: job.video.sourceProjectSlug,
      originalName: job.video.originalName,
    });
    const isLandscape =
      job.video.width != null && job.video.height != null && job.video.width > job.video.height;
    const selectedThumbnailPath = readSelectedThumbnailPath(job.platformOptionsJson, job.video);
    const thumbnailPath = isLandscape
      ? selectedThumbnailPath || job.video.thumbnail16x9Path || job.video.thumbnail9x16Path
      : job.video.thumbnail9x16Path || selectedThumbnailPath || job.video.thumbnail16x9Path;

    return {
      id: job.id,
      videoId: job.videoId,
      platform: job.platform,
      status: job.status,
      lastErrorMessage: job.lastErrorMessage,
      title: job.title,
      displayTitle,
      caption: job.caption,
      remotePostId: job.remotePostId,
      publishedUrl: job.publishedUrl,
      effectiveDateIso: resolveEffectiveCalendarDate({
        status: job.status,
        scheduledAtUtc: job.scheduledAtUtc,
        updatedAt: job.updatedAt,
      }).toISOString(),
      sourceProjectSlug: job.video.sourceProjectSlug,
      durationMs: job.video.durationMs,
      isLandscape,
      thumbnailPath,
      selectedThumbnailPath,
      hasLocalThumbnail: Boolean(
        selectedThumbnailPath || job.video.thumbnail16x9Path || job.video.thumbnail9x16Path
      ),
      youtubeTags: job.platform === "YOUTUBE" ? readYouTubeTags(job.platformOptionsJson) : [],
      kitDraft: extractKitDraftForPlatform(
        job.video.importedKitJson,
        job.platform,
        displayTitle
      ),
      kitUpdatedAtIso: job.video.updatedAt.toISOString(),
      metadataUpdatedAtIso: readMetadataUpdatedAt(job.platformOptionsJson),
      changelog: readMetadataChangelog(job.platformOptionsJson),
      tikTokModeBadge:
        job.platform === "TIKTOK" && job.status === "PUBLISHED" && !job.publishedUrl
          ? readTikTokModeBadge(job.platformOptionsJson, job.remotePostId)
          : null,
      commentBadge: readCommentBadge(job.platformOptionsJson),
      fbStoryBadge:
        job.platform === "FACEBOOK"
          ? readFbStoryBadge(job.platformOptionsJson, job.status)
          : null,
    };
  });

  serialized.sort((a, b) => b.effectiveDateIso.localeCompare(a.effectiveDateIso));

  return (
    <HistoryClient
      initialJobs={serialized}
      totalCount={totalCount}
      initialStatusFilter={initialStatus}
      initialSearch={initialSearch}
    />
  );
}
