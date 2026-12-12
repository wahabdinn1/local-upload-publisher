import type {
  KitMetadataDraft,
  QueuedKitDraft,
} from "@/features/history/metadata-sync";
import { formatBytes, formatJakartaDateTime } from "@/lib/time";
import type { UploadProgressSnapshot } from "@/server/platforms/types";

export type QueueJob = {
  id: string;
  platform: string;
  accountId: string | null;
  status: string;
  title: string | null;
  displayTitle?: string;
  caption: string;
  attributionText: string | null;
  pinnedComment: string | null;
  scheduledAtUtc: string;
  nextRetryAt: string | null;
  attemptCount: number;
  lastErrorMessage: string | null;
  publishedUrl: string | null;
  remotePostId?: string | null;
  platformOptionsJson?: string;
  selectedThumbnailPath?: string | null;
  kitDraft?: KitMetadataDraft | null;
  queuedKitDraft?: QueuedKitDraft | null;
  kitUpdatedAtIso?: string | null;
  metadataUpdatedAtIso?: string | null;
  video: {
    id: string;
    sourceProjectSlug: string | null;
    originalName: string;
    storagePath: string;
    thumbnail9x16Path: string | null;
    thumbnail16x9Path?: string | null;
    durationMs?: number | null;
    width?: number | null;
    height?: number | null;
    sizeBytes: number;
  };
};

export const FILTERS = [
  { id: "ALL", label: "All" },
  { id: "ACTIVE", label: "Uploading / Ready" },
  { id: "SCHEDULED", label: "Scheduled" },
  { id: "ACTION_REQUIRED", label: "Action Required" },
  { id: "FAILED", label: "Failed" },
];

export const STAGE_LABELS: Record<UploadProgressSnapshot["stage"], string> = {
  INITIALIZING: "Initializing upload session",
  UPLOADING_VIDEO: "Uploading video binary",
  UPLOADING_THUMBNAIL: "Uploading custom thumbnail",
  UPLOADING_CAPTIONS: "Uploading .srt captions",
  FINALIZING: "Finalizing remote schedule",
};

export function formatUploadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "Measuring…";
  const mbPerSec = bytesPerSec / (1024 * 1024);
  const mbps = (bytesPerSec * 8) / 1_000_000;
  if (mbPerSec >= 1) {
    return `${mbPerSec.toFixed(2)} MB/s (${mbps.toFixed(1)} Mbps)`;
  }
  const kbPerSec = bytesPerSec / 1024;
  return `${kbPerSec.toFixed(0)} KB/s (${mbps.toFixed(2)} Mbps)`;
}

export function formatEta(bytesUploaded: number, totalBytes: number, bytesPerSec: number): string | null {
  if (bytesPerSec <= 0 || totalBytes <= bytesUploaded) return null;
  const remainingSec = Math.ceil((totalBytes - bytesUploaded) / bytesPerSec);
  if (remainingSec < 60) return `~${remainingSec}s left`;
  const m = Math.floor(remainingSec / 60);
  const s = remainingSec % 60;
  return `~${m}m ${s}s left`;
}

export function getJobProgressInfo(
  job: QueueJob,
  live: UploadProgressSnapshot | null
): { value: number; label: string; detailParts: string[] } {
  if (live && live.jobId === job.id && job.status === "PROCESSING") {
    const speed = formatUploadSpeed(live.bytesPerSec);
    const eta = formatEta(live.bytesUploaded, live.totalBytes, live.bytesPerSec);
    const parts = [
      `${formatBytes(live.bytesUploaded)} / ${formatBytes(live.totalBytes)}`,
      speed,
      ...(eta ? [eta] : []),
    ];
    return {
      value: live.percent,
      label: STAGE_LABELS[live.stage],
      detailParts: parts,
    };
  }

  switch (job.status) {
    case "PLATFORM_SCHEDULED":
      return {
        value: 100,
        label: "Scheduled natively on platform",
        detailParts: job.publishedUrl ? ["Video uploaded and registered"] : [],
      };
    case "PROCESSING":
      return {
        value: 60,
        label: "Worker processing upload…",
        detailParts: [`${formatBytes(job.video.sizeBytes)} video`],
      };
    case "READY":
      return {
        value: 30,
        label: "Ready for local worker pickup",
        detailParts: [`${formatBytes(job.video.sizeBytes)} queued for immediate upload`],
      };
    case "RETRY_WAIT":
      return {
        value: 45,
        label: `Waiting for auto-retry (attempt ${job.attemptCount}/5)`,
        detailParts: [
          job.nextRetryAt
            ? `Next auto-retry at ${formatJakartaDateTime(job.nextRetryAt)}. Resumes from last uploaded chunk.`
            : "Automatic backoff scheduled. Resumes from last uploaded chunk.",
        ],
      };
    case "ACTION_REQUIRED":
      return {
        value: 50,
        label: "Action required (manual upload)",
        detailParts: ["Copy caption and mark published when done"],
      };
    case "FAILED":
      return {
        value: 0,
        label: `Failed after ${job.attemptCount} ${job.attemptCount === 1 ? "attempt" : "attempts"}`,
        detailParts: ["Fix issue or click Retry"],
      };
    default:
      return {
        value: 20,
        label: "Queued for scheduled WIB slot",
        detailParts: [`${formatBytes(job.video.sizeBytes)} ready`],
      };
  }
}
