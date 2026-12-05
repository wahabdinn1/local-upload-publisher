import { prisma } from "@/lib/prisma";
import { QueueClient } from "@/features/queue/queue-client";
import { isTimestampRecent } from "@/lib/time";
import type { UploadProgressSnapshot } from "@/server/platforms/types";

export const dynamic = "force-dynamic";

export default async function QueuePage() {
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
            durationMs: true,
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

  const serialized = jobs.map((j) => ({
    id: j.id,
    platform: j.platform,
    accountId: j.accountId,
    status: j.status,
    title: j.title,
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
    video: j.video,
  }));

  return (
    <QueueClient
      initialJobs={serialized}
      initialWorkerOnline={isTimestampRecent(heartbeat?.lastSeenAt)}
      initialUploadProgress={initialProgress}
      initialLastUploadBytesPerSec={initialLastSpeed}
    />
  );
}
