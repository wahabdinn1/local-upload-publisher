import {
  extractKitDraftForPlatform,
  extractQueuedKitDraftForPlatform,
  readMetadataUpdatedAt,
} from "@/features/history/metadata-sync";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { QueueClient } from "@/features/queue/queue-client";
import { prisma } from "@/lib/prisma";
import { isTimestampRecent } from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import type { UploadProgressSnapshot } from "@/server/platforms/types";

export const dynamic = "force-dynamic";

const VALID_FILTERS = new Set(["ALL", "ACTIVE", "SCHEDULED", "ACTION_REQUIRED", "FAILED"]);

function readSelectedThumb(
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

export default async function QueuePage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const params = await searchParams;
  const rawFilter = params.filter?.toUpperCase();
  const initialFilter = rawFilter && VALID_FILTERS.has(rawFilter) ? rawFilter : "ALL";

  const [jobs, heartbeat, progressSetting, lastSpeedSetting] = await Promise.all([
    prisma.publishJob.findMany({
      where: {
        status: { notIn: ["PUBLISHED", "CANCELLED"] },
      },
      orderBy: { scheduledAtUtc: "asc" },
      include: {
        video: {
          select: {
            id: true,
            sourceProjectSlug: true,
            originalName: true,
            storagePath: true,
            thumbnail9x16Path: true,
            thumbnail16x9Path: true,
            importedKitJson: true,
            updatedAt: true,
            durationMs: true,
            width: true,
            height: true,
            sizeBytes: true,
          },
        },
      },
    }),
    prisma.workerHeartbeat.findUnique({ where: { id: "primary" } }).catch(() => null),
    prisma.appSetting
      .findUnique({ where: { key: "worker.uploadProgress" } })
      .catch(() => null),
    prisma.appSetting
      .findUnique({ where: { key: "worker.lastUploadSpeed" } })
      .catch(() => null),
  ]);

  let initialProgress: UploadProgressSnapshot | null = null;
  if (progressSetting?.value) {
    try {
      const parsed = JSON.parse(progressSetting.value) as UploadProgressSnapshot;
      if (isTimestampRecent(new Date(parsed.updatedAt), 60_000)) {
        initialProgress = parsed;
      }
    } catch {
      initialProgress = null;
    }
  }

  let initialLastSpeed: number | null = null;
  if (lastSpeedSetting?.value) {
    try {
      const parsed = JSON.parse(lastSpeedSetting.value) as { bytesPerSec?: number };
      if (typeof parsed.bytesPerSec === "number" && parsed.bytesPerSec > 0) {
        initialLastSpeed = parsed.bytesPerSec;
      }
    } catch {
      initialLastSpeed = null;
    }
  }

  const serialized = jobs.map((j) => {
    const displayTitle = resolveVideoDisplayTitle({
      jobTitle: j.title,
      metadataJson: j.video.importedKitJson,
      sourceProjectSlug: j.video.sourceProjectSlug,
      originalName: j.video.originalName,
    });
    const selectedThumbnailPath = readSelectedThumb(j.platformOptionsJson, j.video);
    const kitDraft =
      j.platform === "YOUTUBE" || j.platform === "FACEBOOK"
        ? extractKitDraftForPlatform(j.video.importedKitJson, j.platform, displayTitle)
        : null;
    const queuedKitDraft = extractQueuedKitDraftForPlatform(
      j.video.importedKitJson,
      j.platform,
      displayTitle
    );
    return {
      id: j.id,
      platform: j.platform,
      accountId: j.accountId,
      status: j.status,
      title: j.title,
      displayTitle,
      caption: j.caption,
      attributionText: j.attributionText,
      pinnedComment: j.pinnedComment,
      scheduledAtUtc: j.scheduledAtUtc.toISOString(),
      nextRetryAt: j.nextRetryAt ? j.nextRetryAt.toISOString() : null,
      attemptCount: j.attemptCount,
      lastErrorMessage: j.lastErrorMessage,
      publishedUrl: j.publishedUrl,
      remotePostId: j.remotePostId,
      platformOptionsJson: j.platformOptionsJson,
      selectedThumbnailPath,
      kitDraft,
      queuedKitDraft,
      kitUpdatedAtIso: j.video.updatedAt.toISOString(),
      metadataUpdatedAtIso:
        readMetadataUpdatedAt(j.platformOptionsJson) ?? j.updatedAt.toISOString(),
      video: {
        id: j.video.id,
        sourceProjectSlug: j.video.sourceProjectSlug,
        originalName: j.video.originalName,
        storagePath: j.video.storagePath,
        thumbnail9x16Path: j.video.thumbnail9x16Path,
        thumbnail16x9Path: j.video.thumbnail16x9Path,
        durationMs: j.video.durationMs,
        width: j.video.width,
        height: j.video.height,
        sizeBytes: j.video.sizeBytes,
      },
    };
  });

  return (
    <QueueClient
      initialJobs={serialized}
      initialFilter={initialFilter}
      initialWorkerOnline={isTimestampRecent(heartbeat?.lastSeenAt)}
      initialUploadProgress={initialProgress}
      initialLastUploadBytesPerSec={initialLastSpeed}
    />
  );
}
