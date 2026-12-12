import "dotenv/config";
import { resolveAllowedThumbnailRelPath } from "../features/hubz-importer/parser";
import { resolveVideoMediaFilePath } from "../features/hubz-importer/scanner";
import { getEnv } from "../lib/env";
import { resolveSafeMediaPath } from "../lib/media/ffprobe";
import { prisma } from "../lib/prisma";
import { toJakartaDateKey } from "../server/analytics/metrics";
import { syncAllPublishedMetrics } from "../server/analytics/sync";
import { generateWeeklyReport } from "../server/analytics/weekly-report";
import { runAutoImportScanIfEnabled } from "../server/automation/auto-import";
import {
  postAutoCommentForJob,
  processPendingAutoComments,
} from "../server/automation/comments";
import { processPendingAutoFbStories } from "../server/automation/fb-story";
import { getPlatformAdapter } from "../server/platforms";
import { syncFacebookScheduledJobs } from "../server/platforms/facebook";
import type { Platform, UploadProgressSnapshot } from "../server/platforms/types";
import { syncYouTubeScheduledJobs } from "../server/platforms/youtube";
import {
  computeNextRetryAt,
  isRetryablePlatformError,
  MAX_PUBLISH_ATTEMPTS,
} from "../server/publishing/retry";
import { ManagedMediaTunnel } from "./tunnel";

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS || "5000");
const LEASE_MS = 5 * 60 * 1000;
let shuttingDown = false;
let processedCount = 0;

async function updateHeartbeat(status: string, currentJobId: string | null = null) {
  await prisma.workerHeartbeat.upsert({
    where: { id: "primary" },
    create: {
      id: "primary",
      status,
      currentJobId,
      processedCount,
      lastSeenAt: new Date(),
    },
    update: {
      status,
      currentJobId,
      processedCount,
      lastSeenAt: new Date(),
    },
  });
}

async function claimNextDueJob() {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);

  return prisma.$transaction(async (tx) => {
    const candidate = await tx.publishJob.findFirst({
      where: {
        AND: [
          {
            OR: [
              // Native-schedule platforms (e.g. YouTube publishAt) enter READY and upload immediately
              { status: "READY" },
              // Local-triggered platforms wait until scheduledAtUtc <= now
              { status: "SCHEDULED", scheduledAtUtc: { lte: now } },
              // Retries wait only for nextRetryAt <= now (native-schedule retries don't wait for future publishAt)
              { status: "RETRY_WAIT", nextRetryAt: { lte: now } },
              // Reclaim stale PROCESSING jobs whose lease expired (e.g., laptop sleep or worker crash)
              { status: "PROCESSING", lockedUntil: { lt: now } },
            ],
          },
          { OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
        ],
      },
      orderBy: { scheduledAtUtc: "asc" },
    });

    if (!candidate) return null;

    const updated = await tx.publishJob.updateMany({
      where: {
        id: candidate.id,
        status: candidate.status,
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      data: {
        status: "PROCESSING",
        lockedAt: now,
        lockedUntil: leaseUntil,
        attemptCount: { increment: 1 },
      },
    });

    if (updated.count === 0) return null;

    return tx.publishJob.findUnique({
      where: { id: candidate.id },
      include: { video: true },
    });
  });
}

const UPLOAD_PROGRESS_SETTING_KEY = "worker.uploadProgress";
const LAST_UPLOAD_SPEED_SETTING_KEY = "worker.lastUploadSpeed";

async function saveUploadProgress(snapshot: UploadProgressSnapshot | null) {
  if (!snapshot) {
    await prisma.appSetting
      .delete({ where: { key: UPLOAD_PROGRESS_SETTING_KEY } })
      .catch(() => null);
    return;
  }
  await prisma.appSetting
    .upsert({
      where: { key: UPLOAD_PROGRESS_SETTING_KEY },
      create: { key: UPLOAD_PROGRESS_SETTING_KEY, value: JSON.stringify(snapshot) },
      update: { value: JSON.stringify(snapshot) },
    })
    .catch(() => null);
}

async function saveLastUploadSpeed(bytesPerSec: number, updatedAt: string) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return;
  await prisma.appSetting
    .upsert({
      where: { key: LAST_UPLOAD_SPEED_SETTING_KEY },
      create: {
        key: LAST_UPLOAD_SPEED_SETTING_KEY,
        value: JSON.stringify({ bytesPerSec, updatedAt }),
      },
      update: {
        value: JSON.stringify({ bytesPerSec, updatedAt }),
      },
    })
    .catch(() => null);
}

async function processJob(job: NonNullable<Awaited<ReturnType<typeof claimNextDueJob>>>) {
  const startedAt = Date.now();
  await updateHeartbeat("PROCESSING", job.id);

  // Periodically renew the worker lease & heartbeat during long chunked uploads
  const leaseRenewer = setInterval(() => {
    const now = new Date();
    const nextLease = new Date(now.getTime() + LEASE_MS);
    prisma.publishJob
      .updateMany({
        where: { id: job.id, status: "PROCESSING" },
        data: { lockedUntil: nextLease },
      })
      .catch(() => null);
    updateHeartbeat("PROCESSING", job.id).catch(() => null);
  }, 60_000);

  try {
    const adapter = getPlatformAdapter(job.platform as Platform);
    const platformOptions = JSON.parse(job.platformOptionsJson || "{}") as Record<
      string,
      unknown
    >;

    const resolvedFilePath = resolveVideoMediaFilePath(
      job.video.storagePath,
      job.video.sourceProjectSlug
    );
    if (!resolvedFilePath) {
      throw new Error(
        `Source MP4 not found for "${job.video.sourceProjectSlug ?? job.video.originalName}". Ensure the project folder exists under HUBZ_PROJECTS_ROOT.`
      );
    }

    const selectedThumbRel = resolveAllowedThumbnailRelPath(
      job.video,
      platformOptions.thumbnailPath
    );
    const effectiveThumb16x9Rel = selectedThumbRel ?? job.video.thumbnail16x9Path;
    const effectiveThumb9x16Rel = job.video.thumbnail9x16Path;

    let lastMeasuredSpeed = 0;
    let lastMeasuredSpeedAt = new Date().toISOString();

    const result = await adapter.publishOrSchedule({
      jobId: job.id,
      filePath: resolvedFilePath,
      durationMs: job.video.durationMs,
      width: job.video.width,
      height: job.video.height,
      sizeBytes: job.video.sizeBytes,
      thumbnail9x16Path: effectiveThumb9x16Rel
        ? resolveSafeMediaPath(effectiveThumb9x16Rel)
        : null,
      thumbnail16x9Path: effectiveThumb16x9Rel
        ? resolveSafeMediaPath(effectiveThumb16x9Rel)
        : null,
      subtitlePath: job.video.subtitlePath
        ? resolveSafeMediaPath(job.video.subtitlePath)
        : null,
      title: job.title,
      caption: job.caption,
      attributionText: job.attributionText,
      scheduledAt: job.scheduledAtUtc,
      timezone: job.timezone,
      privacy: job.privacy as "PUBLIC" | "UNLISTED" | "PRIVATE",
      accountId: job.accountId,
      platformOptions,
      onProgress: (snapshot) => {
        if (snapshot.bytesPerSec > 0) {
          lastMeasuredSpeed = snapshot.bytesPerSec;
          lastMeasuredSpeedAt = snapshot.updatedAt;
        }
        return saveUploadProgress(snapshot);
      },
    });

    if (lastMeasuredSpeed > 0) {
      await saveLastUploadSpeed(lastMeasuredSpeed, lastMeasuredSpeedAt);
    }

    await prisma.$transaction([
      prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: result.status,
          remoteContainerId: result.remoteContainerId ?? job.remoteContainerId,
          remotePostId: result.remoteId ?? job.remotePostId,
          publishedUrl: result.remoteUrl ?? job.publishedUrl,
          lockedAt: null,
          lockedUntil: null,
          nextRetryAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      }),
      prisma.publishAttempt.create({
        data: {
          jobId: job.id,
          stage: "PUBLISH",
          status: "SUCCESS",
          durationMs: Date.now() - startedAt,
          sanitizedResponse: result.message ?? result.status,
        },
      }),
    ]);

    processedCount += 1;

    if (result.status === "PUBLISHED") {
      await postAutoCommentForJob(job.id).catch((err) => {
        console.error(`[worker] Auto-comment error for job ${job.id}:`, err);
      });
    }
  } catch (err) {
    const classified = isRetryablePlatformError(err);
    const shouldRetry = classified.retryable && job.attemptCount < MAX_PUBLISH_ATTEMPTS;
    const nextRetryAt = shouldRetry
      ? computeNextRetryAt(job.attemptCount, classified.retryAfterSec)
      : null;

    await prisma.$transaction([
      prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: shouldRetry ? "RETRY_WAIT" : "FAILED",
          lockedAt: null,
          lockedUntil: null,
          nextRetryAt,
          lastErrorCode: classified.code,
          lastErrorMessage: classified.message.slice(0, 500),
        },
      }),
      prisma.publishAttempt.create({
        data: {
          jobId: job.id,
          stage: "PUBLISH",
          status: shouldRetry ? "RETRY_WAIT" : "ERROR",
          durationMs: Date.now() - startedAt,
          errorCode: classified.code,
          errorMessage: classified.message.slice(0, 500),
        },
      }),
    ]);
  } finally {
    clearInterval(leaseRenewer);
    await saveUploadProgress(null);
    await updateHeartbeat("IDLE", null);
  }
}

async function syncTunnelFromSettings(tunnel: ManagedMediaTunnel) {
  const env = getEnv();
  const rows = await prisma.appSetting
    .findMany({
      where: { key: { in: ["enableInstagramTunnel", "publicMediaBaseUrl"] } },
    })
    .catch(() => []);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const enabled =
    map.get("enableInstagramTunnel") === "true" || env.ENABLE_SIGNED_MEDIA_SERVER;
  const manualPublicBaseUrl = map.get("publicMediaBaseUrl") ?? "";
  await tunnel.syncDesiredState({ enabled, manualPublicBaseUrl });
}

async function main() {
  const env = getEnv();
  console.log(`[worker] Starting local-social-publisher worker (poll=${POLL_INTERVAL_MS}ms)`);
  const tunnel = new ManagedMediaTunnel(env.SIGNED_MEDIA_PORT);
  await syncTunnelFromSettings(tunnel);

  const stop = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[worker] Shutting down...");
    await tunnel.stop().catch(() => null);
    await updateHeartbeat("STOPPED", null).catch(() => null);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const AUTO_IMPORT_INTERVAL_MS = 60 * 1000;
  const AUTO_COMMENT_INTERVAL_MS = 2 * 60 * 1000;
  const AUTO_FB_STORY_INTERVAL_MS = 60 * 1000;
  const RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
  const ANALYTICS_SYNC_INTERVAL_MS = 30 * 60 * 1000;
  let lastAutoImportAt = 0;
  let lastAutoCommentAt = 0;
  let lastAutoFbStoryAt = 0;
  let lastReconcileAt = 0;
  let lastAnalyticsSyncAt = 0;

  while (!shuttingDown) {
    try {
      await updateHeartbeat("IDLE", null);
      await syncTunnelFromSettings(tunnel);
      const job = await claimNextDueJob();
      if (job) {
        await processJob(job);
      } else {
        const nowMs = Date.now();
        if (nowMs - lastAutoImportAt >= AUTO_IMPORT_INTERVAL_MS) {
          lastAutoImportAt = nowMs;
          await runAutoImportScanIfEnabled().catch((err) => {
            console.error("[worker] Auto-import watcher error:", err);
          });
        }
        if (nowMs - lastReconcileAt >= RECONCILE_INTERVAL_MS) {
          lastReconcileAt = nowMs;
          await Promise.all([
            syncYouTubeScheduledJobs().catch((err) => {
              console.error("[worker] YouTube status reconcile error:", err);
            }),
            syncFacebookScheduledJobs().catch((err) => {
              console.error("[worker] Facebook status reconcile error:", err);
            }),
          ]);
        }
        if (nowMs - lastAutoCommentAt >= AUTO_COMMENT_INTERVAL_MS) {
          lastAutoCommentAt = nowMs;
          await processPendingAutoComments().catch((err) => {
            console.error("[worker] Auto-comment sweep error:", err);
          });
        }
        if (nowMs - lastAutoFbStoryAt >= AUTO_FB_STORY_INTERVAL_MS) {
          lastAutoFbStoryAt = nowMs;
          await processPendingAutoFbStories(nowMs).catch((err) => {
            console.error("[worker] Auto-FB-Story sweep error:", err);
          });
        }
        if (nowMs - lastAnalyticsSyncAt >= ANALYTICS_SYNC_INTERVAL_MS) {
          lastAnalyticsSyncAt = nowMs;
          // Keep heartbeat fresh during long syncs so health checks do not
          // report the worker offline while it is actually working.
          const syncHeartbeat = setInterval(() => {
            void updateHeartbeat("SYNCING", null).catch(() => null);
          }, 15000);
          try {
          // Light sync (every cycle): statistics only, cheap quota.
          await syncAllPublishedMetrics({ extended: false }).catch((err) => {
            console.error("[worker] Analytics metrics sync error:", err);
          });
          // Weekly extended sync + report: Sundays (Asia/Jakarta), with
          // catch-up when the last extended sync is over 7 days old.
          try {
            const lastExt = await prisma.appSetting.findUnique({
              where: { key: "analytics.lastExtendedAt" },
            });
            const lastExtMs = lastExt ? Date.parse(lastExt.value) : 0;
            const jakartaWeekday = new Intl.DateTimeFormat("en-US", {
              timeZone: "Asia/Jakarta",
              weekday: "short",
            }).format(new Date(nowMs));
            const todayKey = toJakartaDateKey(new Date(nowMs));
            const alreadyToday =
              lastExtMs > 0 && toJakartaDateKey(new Date(lastExtMs)) === todayKey;
            const stale = !lastExtMs || nowMs - lastExtMs > 7 * 86400000;
            if (!alreadyToday && (jakartaWeekday === "Sun" || stale)) {
              const ext = await syncAllPublishedMetrics({ extended: true });
              if (ext.extendedSynced) {
                await prisma.appSetting.upsert({
                  where: { key: "analytics.lastExtendedAt" },
                  create: {
                    key: "analytics.lastExtendedAt",
                    value: new Date(nowMs).toISOString(),
                  },
                  update: { value: new Date(nowMs).toISOString() },
                });
                const report = await generateWeeklyReport(new Date(nowMs));
                if (report) {
                  console.log(`[worker] Weekly analytics report written: ${report.filePath}`);
                }
              } else {
                console.error(
                  "[worker] Weekly extended sync did not confirm Analytics success; will retry on next cycle.",
                  ext.errors.slice(0, 2)
                );
              }
            }
          } catch (err) {
            console.error("[worker] Weekly extended analytics error:", err);
          }
          } finally {
            clearInterval(syncHeartbeat);
          }
        }
      }
    } catch (err) {
      console.error("[worker] Loop error:", err);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

main();
