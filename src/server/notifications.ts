import fs from "node:fs";
import { getHubzProjectsRoots } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { isTimestampRecent } from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import {
  computeMetadataDiff,
  computeQueuedJobKitDiff,
  extractKitDraftForPlatform,
  extractQueuedKitDraftForPlatform,
  isKitDriftActionable,
  readMetadataUpdatedAt,
} from "@/features/history/metadata-sync";
import { discoverHubzProjectDirs } from "@/features/hubz-importer/scanner";

export type NotificationSeverity = "error" | "warning" | "info";

export type NotificationCategory =
  | "unimported_projects"
  | "failed_jobs"
  | "action_required"
  | "kit_drift"
  | "queued_kit_drift"
  | "account_reconnect"
  | "worker_standby";

export type NotificationItem = {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  description: string;
  count: number;
  href: string;
  hrefLabel: string;
  actionType?: "import_projects" | "retry_failed";
  actionLabel?: string;
  slugs?: string[];
};

export type ActionableNotificationsPayload = {
  totalCount: number;
  items: NotificationItem[];
  workerOnline: boolean;
  generatedAt: string;
};

export type NotificationSignals = {
  unimportedSlugs: string[];
  failedJobsCount: number;
  actionRequiredCount: number;
  kitDriftCount: number;
  queuedKitDriftCount?: number;
  reconnectAccounts: Array<{ platform: string; displayName: string }>;
  workerOnline: boolean;
  activeQueuedCount: number;
};

function formatPreviewList(values: string[], max = 3): string {
  if (values.length === 0) return "";
  const head = values.slice(0, max).join(", ");
  const extra = values.length - max;
  return extra > 0 ? `${head}, +${extra} more` : head;
}

export function buildActionableNotifications(
  signals: NotificationSignals,
  nowIso = new Date().toISOString()
): ActionableNotificationsPayload {
  const items: NotificationItem[] = [];

  if (signals.reconnectAccounts.length > 0) {
    const names = signals.reconnectAccounts.map((a) => `${a.platform} (${a.displayName})`);
    items.push({
      id: "account_reconnect",
      category: "account_reconnect",
      severity: "error",
      title:
        signals.reconnectAccounts.length === 1
          ? "1 connected account needs reconnect"
          : `${signals.reconnectAccounts.length} connected accounts need reconnect`,
      description: formatPreviewList(names, 2),
      count: signals.reconnectAccounts.length,
      href: "/accounts",
      hrefLabel: "Open accounts",
    });
  }

  if (signals.failedJobsCount > 0) {
    items.push({
      id: "failed_jobs",
      category: "failed_jobs",
      severity: "error",
      title:
        signals.failedJobsCount === 1
          ? "1 publish job failed"
          : `${signals.failedJobsCount} publish jobs failed`,
      description: "Retry failed jobs or review error details in Queue.",
      count: signals.failedJobsCount,
      href: "/queue",
      hrefLabel: "Open queue",
      actionType: "retry_failed",
      actionLabel: "Retry all",
    });
  }

  if (signals.actionRequiredCount > 0) {
    items.push({
      id: "action_required",
      category: "action_required",
      severity: "warning",
      title:
        signals.actionRequiredCount === 1
          ? "1 TikTok assisted job needs manual action"
          : `${signals.actionRequiredCount} TikTok assisted jobs need manual action`,
      description: "Copy caption and mark as posted once finished in the TikTok app.",
      count: signals.actionRequiredCount,
      href: "/queue",
      hrefLabel: "Open queue",
    });
  }

  if (!signals.workerOnline && signals.activeQueuedCount > 0) {
    items.push({
      id: "worker_standby",
      category: "worker_standby",
      severity: "warning",
      title: "Background worker is standby",
      description: `${signals.activeQueuedCount} queued ${signals.activeQueuedCount === 1 ? "job is" : "jobs are"} waiting. Start pnpm dev:all or pnpm worker:dev.`,
      count: 1,
      href: "/queue",
      hrefLabel: "Check queue",
    });
  }

  if (signals.unimportedSlugs.length > 0) {
    const n = signals.unimportedSlugs.length;
    items.push({
      id: "unimported_projects",
      category: "unimported_projects",
      severity: "info",
      title: n === 1 ? "1 new project ready to import" : `${n} new projects ready to import`,
      description: formatPreviewList(signals.unimportedSlugs, 3),
      count: n,
      href: "/library",
      hrefLabel: "Open library",
      actionType: "import_projects",
      actionLabel: n === 1 ? "Import now" : `Import all (${n})`,
      slugs: signals.unimportedSlugs,
    });
  }

  if (signals.kitDriftCount > 0) {
    const n = signals.kitDriftCount;
    items.push({
      id: "kit_drift",
      category: "kit_drift",
      severity: "info",
      title:
        n === 1
          ? "1 live post has updated kit metadata"
          : `${n} live posts have updated kit metadata`,
      description: "Review Before/After diff and sync local kit edits to YouTube or Facebook.",
      count: n,
      href: "/history?status=DRIFT",
      hrefLabel: "Review in history",
    });
  }

  const queuedDrift = signals.queuedKitDriftCount ?? 0;
  if (queuedDrift > 0) {
    items.push({
      id: "queued_kit_drift",
      category: "queued_kit_drift",
      severity: "info",
      title:
        queuedDrift === 1
          ? "1 scheduled job has updated kit metadata"
          : `${queuedDrift} scheduled jobs have updated kit metadata`,
      description: "Open Queue to load the updated local kit draft before upload starts.",
      count: queuedDrift,
      href: "/queue?filter=SCHEDULED",
      hrefLabel: "Review in queue",
    });
  }

  const totalCount = items.reduce((sum, item) => sum + item.count, 0);
  return { totalCount, items, workerOnline: signals.workerOnline, generatedAt: nowIso };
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

export async function loadActionableNotifications(): Promise<ActionableNotificationsPayload> {
  const now = new Date();
  const existingRoots = getHubzProjectsRoots().filter((r) => fs.existsSync(r));

  const [
    importedVideos,
    failedJobsCount,
    actionRequiredCount,
    activeQueuedCount,
    heartbeat,
    accounts,
    liveEditableJobs,
    queuedLocalJobs,
  ] = await Promise.all([
    prisma.video
      .findMany({
        where: { sourceProjectSlug: { not: null } },
        select: { sourceProjectSlug: true },
      })
      .catch(() => []),
    prisma.publishJob.count({ where: { status: "FAILED" } }).catch(() => 0),
    prisma.publishJob.count({ where: { status: "ACTION_REQUIRED" } }).catch(() => 0),
    prisma.publishJob
      .count({
        where: { status: { in: ["SCHEDULED", "READY", "PROCESSING", "RETRY_WAIT"] } },
      })
      .catch(() => 0),
    prisma.workerHeartbeat.findUnique({ where: { id: "primary" } }).catch(() => null),
    prisma.connectedAccount
      .findMany({
        select: {
          platform: true,
          displayName: true,
          status: true,
          expiresAt: true,
          refreshTokenCiphertext: true,
        },
      })
      .catch(() => []),
    prisma.publishJob
      .findMany({
        where: {
          platform: { in: ["YOUTUBE", "FACEBOOK"] },
          status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED"] },
          remotePostId: { not: null },
        },
        orderBy: { updatedAt: "desc" },
        take: 150,
        select: {
          platform: true,
          title: true,
          caption: true,
          platformOptionsJson: true,
          video: {
            select: {
              importedKitJson: true,
              sourceProjectSlug: true,
              originalName: true,
              updatedAt: true,
            },
          },
        },
      })
      .catch(() => []),
    prisma.publishJob
      .findMany({
        where: {
          status: { in: ["SCHEDULED", "READY", "RETRY_WAIT"] },
        },
        orderBy: { scheduledAtUtc: "asc" },
        take: 150,
        select: {
          platform: true,
          title: true,
          caption: true,
          pinnedComment: true,
          platformOptionsJson: true,
          updatedAt: true,
          video: {
            select: {
              importedKitJson: true,
              sourceProjectSlug: true,
              originalName: true,
              updatedAt: true,
            },
          },
        },
      })
      .catch(() => []),
  ]);

  const importedSlugSet = new Set(
    importedVideos
      .map((v) => v.sourceProjectSlug)
      .filter((s): s is string => Boolean(s))
  );

  const unimportedSlugs =
    existingRoots.length > 0
      ? discoverHubzProjectDirs(existingRoots)
          .map((d) => d.slug)
          .filter((slug) => !importedSlugSet.has(slug))
      : [];

  const reconnectAccounts = accounts
    .filter(
      (a) =>
        a.status !== "CONNECTED" ||
        (a.expiresAt !== null && a.expiresAt < now && !a.refreshTokenCiphertext)
    )
    .map((a) => ({ platform: a.platform, displayName: a.displayName }));

  let kitDriftCount = 0;
  for (const job of liveEditableJobs) {
    if (!job.video.importedKitJson) continue;
    const displayTitle = resolveVideoDisplayTitle({
      jobTitle: job.title,
      metadataJson: job.video.importedKitJson,
      sourceProjectSlug: job.video.sourceProjectSlug,
      originalName: job.video.originalName,
    });
    const draft = extractKitDraftForPlatform(
      job.video.importedKitJson,
      job.platform,
      displayTitle
    );
    if (!draft) continue;
    const diff = computeMetadataDiff(
      {
        title: job.title ?? displayTitle,
        caption: job.caption,
        tags: job.platform === "YOUTUBE" ? readYouTubeTags(job.platformOptionsJson) : [],
      },
      draft,
      job.platform as "YOUTUBE" | "FACEBOOK"
    );
    if (
      isKitDriftActionable(diff, {
        metadataUpdatedAtIso: readMetadataUpdatedAt(job.platformOptionsJson),
        kitUpdatedAtIso: job.video.updatedAt.toISOString(),
      })
    ) {
      kitDriftCount += 1;
    }
  }

  let queuedKitDriftCount = 0;
  for (const job of queuedLocalJobs) {
    if (!job.video.importedKitJson) continue;
    const displayTitle = resolveVideoDisplayTitle({
      jobTitle: job.title,
      metadataJson: job.video.importedKitJson,
      sourceProjectSlug: job.video.sourceProjectSlug,
      originalName: job.video.originalName,
    });
    const draft = extractQueuedKitDraftForPlatform(
      job.video.importedKitJson,
      job.platform,
      displayTitle
    );
    if (!draft) continue;
    const diff = computeQueuedJobKitDiff(
      {
        title: job.title ?? displayTitle,
        caption: job.caption,
        tags: job.platform === "YOUTUBE" ? readYouTubeTags(job.platformOptionsJson) : [],
        pinnedComment: job.pinnedComment,
      },
      draft,
      job.platform
    );
    if (
      isKitDriftActionable(diff, {
        metadataUpdatedAtIso:
          readMetadataUpdatedAt(job.platformOptionsJson) ?? job.updatedAt.toISOString(),
        kitUpdatedAtIso: job.video.updatedAt.toISOString(),
      })
    ) {
      queuedKitDriftCount += 1;
    }
  }

  return buildActionableNotifications(
    {
      unimportedSlugs,
      failedJobsCount,
      actionRequiredCount,
      kitDriftCount,
      queuedKitDriftCount,
      reconnectAccounts,
      workerOnline: isTimestampRecent(heartbeat?.lastSeenAt),
      activeQueuedCount,
    },
    now.toISOString()
  );
}
