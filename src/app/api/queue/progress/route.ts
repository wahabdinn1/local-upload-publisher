import { NextResponse } from "next/server";
import {
  extractKitDraftForPlatform,
  extractQueuedKitDraftForPlatform,
  readMetadataUpdatedAt,
} from "@/features/history/metadata-sync";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isTimestampRecent } from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import type { UploadProgressSnapshot } from "@/server/platforms/types";

export const dynamic = "force-dynamic";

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

export async function GET() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const [jobs, heartbeat, progressSetting, lastSpeedSetting] = await Promise.all([
    prisma.publishJob.findMany({
      where: { status: { notIn: ["PUBLISHED", "CANCELLED"] } },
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

  let uploadProgress: UploadProgressSnapshot | null = null;
  if (progressSetting?.value) {
    try {
      const parsed = JSON.parse(progressSetting.value) as UploadProgressSnapshot;
      const ageMs = Date.now() - Date.parse(parsed.updatedAt);
      if (Number.isFinite(ageMs) && ageMs < 60_000) {
        uploadProgress = parsed;
      }
    } catch {
      uploadProgress = null;
    }
  }

  let lastUploadBytesPerSec: number | null = null;
  if (lastSpeedSetting?.value) {
    try {
      const parsed = JSON.parse(lastSpeedSetting.value) as { bytesPerSec?: number };
      if (typeof parsed.bytesPerSec === "number" && parsed.bytesPerSec > 0) {
        lastUploadBytesPerSec = parsed.bytesPerSec;
      }
    } catch {
      lastUploadBytesPerSec = null;
    }
  }

  return NextResponse.json({
    workerOnline: isTimestampRecent(heartbeat?.lastSeenAt),
    uploadProgress,
    lastUploadBytesPerSec,
    jobs: jobs.map((j) => {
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
    }),
  });
}
