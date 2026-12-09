"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  Gauge,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Zap,
} from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import type { KitMetadataDraft } from "@/features/history/metadata-sync";
import { RemoteMetadataButton } from "@/features/history/remote-metadata-button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import {
  formatBytes,
  formatJakartaDateTime,
  jakartaLocalInputToUtc,
  utcToJakartaLocalInput,
} from "@/lib/time";
import type { UploadProgressSnapshot } from "@/server/platforms/types";

type QueueJob = {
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

const FILTERS = [
  { id: "ALL", label: "All" },
  { id: "ACTIVE", label: "Uploading / Ready" },
  { id: "SCHEDULED", label: "Scheduled" },
  { id: "ACTION_REQUIRED", label: "Action Required" },
  { id: "FAILED", label: "Failed" },
];

const STAGE_LABELS: Record<UploadProgressSnapshot["stage"], string> = {
  INITIALIZING: "Initializing upload session",
  UPLOADING_VIDEO: "Uploading video binary",
  UPLOADING_THUMBNAIL: "Uploading custom thumbnail",
  UPLOADING_CAPTIONS: "Uploading .srt captions",
  FINALIZING: "Finalizing remote schedule",
};

function formatUploadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "Measuring…";
  const mbPerSec = bytesPerSec / (1024 * 1024);
  const mbps = (bytesPerSec * 8) / 1_000_000;
  if (mbPerSec >= 1) {
    return `${mbPerSec.toFixed(2)} MB/s (${mbps.toFixed(1)} Mbps)`;
  }
  const kbPerSec = bytesPerSec / 1024;
  return `${kbPerSec.toFixed(0)} KB/s (${mbps.toFixed(2)} Mbps)`;
}

function formatEta(bytesUploaded: number, totalBytes: number, bytesPerSec: number): string | null {
  if (bytesPerSec <= 0 || totalBytes <= bytesUploaded) return null;
  const remainingSec = Math.ceil((totalBytes - bytesUploaded) / bytesPerSec);
  if (remainingSec < 60) return `~${remainingSec}s left`;
  const m = Math.floor(remainingSec / 60);
  const s = remainingSec % 60;
  return `~${m}m ${s}s left`;
}

function getJobProgressInfo(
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

export function QueueClient({
  initialJobs,
  initialFilter = "ALL",
  initialWorkerOnline,
  initialUploadProgress,
  initialLastUploadBytesPerSec,
}: {
  initialJobs: QueueJob[];
  initialFilter?: string;
  initialWorkerOnline: boolean;
  initialUploadProgress: UploadProgressSnapshot | null;
  initialLastUploadBytesPerSec: number | null;
}) {
  const router = useRouter();
  const [jobs, setJobs] = useState<QueueJob[]>(initialJobs);
  const [workerOnline, setWorkerOnline] = useState<boolean>(initialWorkerOnline);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressSnapshot | null>(
    initialUploadProgress
  );
  const [lastUploadBytesPerSec, setLastUploadBytesPerSec] = useState<number | null>(
    initialLastUploadBytesPerSec
  );
  const [filter, setFilter] = useState<string>(initialFilter);
  const [prevInitialFilter, setPrevInitialFilter] = useState<string>(initialFilter);
  if (initialFilter !== prevInitialFilter) {
    setPrevInitialFilter(initialFilter);
    setFilter(initialFilter);
  }
  const [completeJob, setCompleteJob] = useState<QueueJob | null>(null);
  const [markingPublished, setMarkingPublished] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<QueueJob | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<QueueJob | null>(null);
  const [rescheduleWib, setRescheduleWib] = useState("");
  const [savingReschedule, setSavingReschedule] = useState(false);
  const [editTarget, setEditTarget] = useState<QueueJob | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCaption, setEditCaption] = useState("");
  const [editPinnedComment, setEditPinnedComment] = useState("");
  const [editScheduledWib, setEditScheduledWib] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [publishingNowId, setPublishingNowId] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState("");
  const [syncingStatus, setSyncingStatus] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);

  async function handleRetryAll() {
    setRetryingAll(true);
    try {
      const res = await fetch("/api/queue/retry-all", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        count?: number;
        updates?: Array<{ id: string; status: string }>;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to retry failed jobs.");
        return;
      }
      const statusById = new Map((data.updates ?? []).map((u) => [u.id, u.status]));
      setJobs((prev) =>
        prev.map((j) =>
          statusById.has(j.id)
            ? {
                ...j,
                status: statusById.get(j.id)!,
                attemptCount: 0,
                nextRetryAt: null,
                lastErrorMessage: null,
              }
            : j
        )
      );
      toast.success(`Requeued ${data.count ?? 0} job${data.count === 1 ? "" : "s"}.`);
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while retrying failed jobs.");
    } finally {
      setRetryingAll(false);
    }
  }

  function openEditDialog(job: QueueJob) {
    setEditTarget(job);
    setEditTitle(job.title ?? "");
    setEditCaption(job.caption);
    setEditPinnedComment(job.pinnedComment ?? "");
    setEditScheduledWib(utcToJakartaLocalInput(new Date(job.scheduledAtUtc)));
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    const cleanCaption = editCaption.trim();
    if (!cleanCaption) {
      toast.error("Caption cannot be empty.");
      return;
    }
    let scheduledIso: string | undefined;
    if (editScheduledWib) {
      try {
        scheduledIso = jakartaLocalInputToUtc(editScheduledWib).toISOString();
      } catch {
        toast.error("Invalid schedule time.");
        return;
      }
    }

    setSavingEdit(true);
    try {
      const supportsTitle = editTarget.platform === "YOUTUBE" || editTarget.platform === "FACEBOOK";
      const nextTitle = supportsTitle ? editTitle.trim() || null : editTarget.title;
      const nextPinned = editPinnedComment.trim() || null;

      const res = await fetch(`/api/jobs/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(supportsTitle ? { title: nextTitle } : {}),
          caption: cleanCaption,
          pinnedComment: nextPinned,
          ...(scheduledIso ? { scheduledAtUtc: scheduledIso } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to update job.");
        return;
      }
      setJobs((prev) =>
        prev.map((j) =>
          j.id === editTarget.id
            ? {
                ...j,
                title: nextTitle,
                caption: cleanCaption,
                pinnedComment: nextPinned,
                ...(scheduledIso ? { scheduledAtUtc: scheduledIso } : {}),
              }
            : j
        )
      );
      toast.success("Job details updated.");
      setEditTarget(null);
      router.refresh();
    } catch {
      toast.error("Network error while updating job.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSyncStatus() {
    setSyncingStatus(true);
    try {
      const res = await fetch("/api/queue/sync", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        checked?: number;
        updatedToPublished?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to sync status from YouTube.");
        return;
      }
      const progRes = await fetch("/api/queue/progress", { cache: "no-store" });
      if (progRes.ok) {
        const progData = (await progRes.json()) as {
          workerOnline: boolean;
          uploadProgress: UploadProgressSnapshot | null;
          jobs: QueueJob[];
        };
        setWorkerOnline(progData.workerOnline);
        setUploadProgress(progData.uploadProgress);
        setJobs(progData.jobs);
      }
      toast.success(
        data.updatedToPublished
          ? `Synced ${data.checked} videos, ${data.updatedToPublished} moved to Published.`
          : `Checked ${data.checked ?? 0} scheduled videos. All statuses up to date.`
      );
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while syncing status.");
    } finally {
      setSyncingStatus(false);
    }
  }

  const hasActiveTransfer = jobs.some(
    (j) => j.status === "PROCESSING" || j.status === "READY" || j.status === "RETRY_WAIT"
  );

  // Live poll worker progress & upload throughput (pauses when tab is hidden)
  useEffect(() => {
    const intervalMs = hasActiveTransfer ? 1500 : 6000;
    let cancelled = false;

    async function poll() {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/queue/progress", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          workerOnline: boolean;
          uploadProgress: UploadProgressSnapshot | null;
          lastUploadBytesPerSec: number | null;
          jobs: QueueJob[];
        };
        if (cancelled) return;
        setWorkerOnline(data.workerOnline);
        setUploadProgress(data.uploadProgress);
        setLastUploadBytesPerSec(data.lastUploadBytesPerSec);
        setJobs(data.jobs);
      } catch {
        // Ignore transient polling failures
      }
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") {
        void poll();
      }
    }

    const timer = window.setInterval(poll, intervalMs);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [hasActiveTransfer]);

  function matchesFilter(job: QueueJob, f: string): boolean {
    if (f === "ALL") return true;
    if (f === "ACTIVE") {
      return (
        job.status === "READY" ||
        job.status === "PROCESSING" ||
        job.status === "RETRY_WAIT"
      );
    }
    if (f === "SCHEDULED") {
      return job.status === "SCHEDULED" || job.status === "PLATFORM_SCHEDULED";
    }
    return job.status === f;
  }

  const filtered = jobs.filter((j) => matchesFilter(j, filter));

  const nonFailedJobs = jobs.filter((j) => j.status !== "FAILED");
  const overallPercent =
    nonFailedJobs.length === 0
      ? 0
      : Math.round(
          nonFailedJobs.reduce(
            (acc, j) => acc + getJobProgressInfo(j, uploadProgress).value,
            0
          ) / nonFailedJobs.length
        );
  const activeJobCount = jobs.filter(
    (j) => j.status === "READY" || j.status === "PROCESSING" || j.status === "RETRY_WAIT"
  ).length;
  const scheduledPlatformCount = jobs.filter(
    (j) => j.status === "PLATFORM_SCHEDULED"
  ).length;
  const retryableCount = jobs.filter(
    (j) => j.status === "FAILED" || j.status === "RETRY_WAIT"
  ).length;

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied to clipboard.`);
    } catch {
      toast.error(`Could not copy ${label.toLowerCase()} to clipboard.`);
    }
  }

  async function confirmCancel() {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/jobs/${cancelTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to cancel job.");
        return;
      }
      setJobs((prev) => prev.filter((j) => j.id !== cancelTarget.id));
      setCancelTarget(null);
      toast.success("Publish job cancelled.");
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while cancelling job.");
    } finally {
      setCancelling(false);
    }
  }

  async function handlePublishNow(job: QueueJob) {
    setPublishingNowId(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}/publish-now`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        action?: string;
        message?: string;
        error?: string;
        job?: { status: string; scheduledAtUtc: string };
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to trigger immediate publish.");
        return;
      }
      if (data.action === "published_live" || data.action === "already_published") {
        setJobs((prev) => prev.filter((j) => j.id !== job.id));
      } else if (data.job) {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? {
                  ...j,
                  status: data.job!.status,
                  scheduledAtUtc: data.job!.scheduledAtUtc,
                  lastErrorMessage: null,
                }
              : j
          )
        );
      }
      toast.success(data.message ?? "Queued for immediate publish.");
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while triggering immediate publish.");
    } finally {
      setPublishingNowId(null);
    }
  }

  function openReschedule(job: QueueJob) {
    setRescheduleTarget(job);
    setRescheduleWib(utcToJakartaLocalInput(new Date(job.scheduledAtUtc)));
  }

  async function handleSaveReschedule() {
    if (!rescheduleTarget || !rescheduleWib) return;
    let nextUtc: Date;
    try {
      nextUtc = jakartaLocalInputToUtc(rescheduleWib);
    } catch {
      toast.error("Invalid WIB date and time.");
      return;
    }

    setSavingReschedule(true);
    try {
      const res = await fetch(`/api/jobs/${rescheduleTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAtUtc: nextUtc.toISOString() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to reschedule job.");
        return;
      }
      setJobs((prev) =>
        prev.map((j) =>
          j.id === rescheduleTarget.id
            ? { ...j, scheduledAtUtc: nextUtc.toISOString() }
            : j
        )
      );
      setRescheduleTarget(null);
      toast.success("Updated scheduled publish time.");
      router.refresh();
    } catch {
      toast.error("Network error while rescheduling job.");
    } finally {
      setSavingReschedule(false);
    }
  }

  async function handleRetry(id: string) {
    if (retryingJobId) return;
    setRetryingJobId(id);
    try {
      const res = await fetch(`/api/jobs/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "SCHEDULED" }),
      });
      const data = (await res.json().catch(() => null)) as {
        job?: { status: string };
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error ?? "Failed to requeue job.");
        return;
      }
      const nextStatus = data?.job?.status ?? "SCHEDULED";
      setJobs((prev) =>
        prev.map((j) =>
          j.id === id ? { ...j, status: nextStatus, lastErrorMessage: null } : j
        )
      );
      toast.success("Job requeued.");
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while retrying job.");
    } finally {
      setRetryingJobId(null);
    }
  }

  async function handleMarkPublished() {
    if (!completeJob || markingPublished) return;
    setMarkingPublished(true);
    try {
      const res = await fetch(`/api/jobs/${completeJob.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "PUBLISHED",
          publishedUrl: publishedUrl.trim() ? publishedUrl.trim() : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Invalid URL or failed to update job.");
        return;
      }
      setJobs((prev) => prev.filter((j) => j.id !== completeJob.id));
      setCompleteJob(null);
      setPublishedUrl("");
      toast.success("Job marked as published.");
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while updating job.");
    } finally {
      setMarkingPublished(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Publish queue
          </h1>
          <p className="text-sm text-muted-foreground">
            Live local worker dispatch progress, upload throughput, TikTok Inbox Drafts, and assisted tasks.
          </p>
        </div>

        {/* Chunky Neobrutalism Filter Tabs */}
        <div
          role="tablist"
          aria-label="Filter queue by status"
          className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
        >
          {FILTERS.map((f) => {
            const active = filter === f.id;
            const count = jobs.filter((j) => matchesFilter(j, f.id)).length;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={
                  active
                    ? "h-8 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {f.label} <span className="tabular-num ml-1">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Queue Progress & Upload Speed Card */}
      {jobs.length > 0 && (
        <section
          aria-label="Queue progress summary"
          className="neo-card overflow-hidden"
        >
          {/* Band 1: Header bar (never crowds counters) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border bg-background px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-bold text-foreground">Dispatch pipeline</h2>
              <span
                className={
                  workerOnline
                    ? "pill-success inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap"
                    : "pill-warning inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap"
                }
              >
                <Activity className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{workerOnline ? "Worker online" : "Worker standby"}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {retryableCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  onClick={handleRetryAll}
                  disabled={retryingAll}
                  className="cursor-pointer font-bold"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>{retryingAll ? "Retrying…" : `Retry all (${retryableCount})`}</span>
                </Button>
              )}

              {scheduledPlatformCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  onClick={handleSyncStatus}
                  disabled={syncingStatus}
                  className="cursor-pointer font-bold"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>{syncingStatus ? "Syncing…" : "Sync status"}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Band 2: Clean 4-column telemetry grid */}
          <dl className="grid grid-cols-2 lg:grid-cols-4 divide-y-2 lg:divide-y-0 lg:divide-x-2 divide-border border-b-2 border-border text-xs">
            <div className="p-4 space-y-1">
              <dt className="font-bold text-muted-foreground">Uploading / ready</dt>
              <dd className="tabular-num font-heading text-2xl font-bold text-foreground">
                {activeJobCount}
              </dd>
            </div>
            <div className="p-4 space-y-1">
              <dt className="font-bold text-muted-foreground">On platform</dt>
              <dd className="tabular-num font-heading text-2xl font-bold text-foreground">
                {scheduledPlatformCount}
              </dd>
            </div>
            <div className="p-4 space-y-1">
              <dt className="font-bold text-muted-foreground">Total in queue</dt>
              <dd className="tabular-num font-heading text-2xl font-bold text-foreground">
                {jobs.length}
              </dd>
            </div>
            <div className="p-4 space-y-1">
              <dt className="flex items-center gap-1.5 font-bold text-muted-foreground">
                <Gauge className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Upload speed</span>
              </dt>
              <dd className="tabular-num font-mono text-sm font-bold text-foreground leading-snug">
                {uploadProgress && uploadProgress.bytesPerSec > 0
                  ? formatUploadSpeed(uploadProgress.bytesPerSec)
                  : lastUploadBytesPerSec
                    ? `Last: ${formatUploadSpeed(lastUploadBytesPerSec)}`
                    : activeJobCount > 0
                      ? "Measuring first 2 MB…"
                      : "Idle"}
              </dd>
            </div>
          </dl>

          {/* Band 3: Overall Progress Bar */}
          <div className="p-5">
            <Progress value={overallPercent}>
              <ProgressLabel className="text-xs font-bold">
                Overall queue pipeline
              </ProgressLabel>
              <ProgressValue className="text-xs font-mono font-bold" />
            </Progress>
          </div>
        </section>
      )}

      {filtered.length === 0 ? (
        <div className="neo-card flex flex-col items-center justify-center gap-3 p-12 text-center">
          <p className="text-sm font-bold text-foreground">
            {jobs.length === 0 ? "Your publish queue is empty" : "No jobs match this filter"}
          </p>
          <p className="max-w-[44ch] text-xs text-muted-foreground">
            {jobs.length === 0
              ? "Select imported videos and schedule them across YouTube, Facebook, Instagram, and TikTok."
              : "Switch back to All to inspect your other queued jobs."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {jobs.length === 0 ? (
              <>
                <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>Open batch compose</span>
                </Button>
                <Button
                  size="sm"
                  variant="neutral"
                  nativeButton={false}
                  render={<Link href="/history" />}
                >
                  View history
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="neutral"
                onClick={() => setFilter("ALL")}
                className="cursor-pointer font-bold"
              >
                Show all jobs ({jobs.length})
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="neo-card divide-y-2 divide-border overflow-hidden">
          {filtered.map((job, idx) => {
            const fullCaption = job.attributionText
              ? `${job.caption}\n\n${job.attributionText}`
              : job.caption;
            const prog = getJobProgressInfo(job, uploadProgress);
            const isLandscape =
              job.video.width != null &&
              job.video.height != null &&
              job.video.width > job.video.height;
            const thumbPath = isLandscape
              ? job.selectedThumbnailPath ||
                job.video.thumbnail16x9Path ||
                job.video.thumbnail9x16Path
              : job.video.thumbnail9x16Path ||
                job.selectedThumbnailPath ||
                job.video.thumbnail16x9Path;
            let parsedOpts: Record<string, unknown> = {};
            try {
              parsedOpts = job.platformOptionsJson
                ? (JSON.parse(job.platformOptionsJson) as Record<string, unknown>)
                : {};
            } catch {
              parsedOpts = {};
            }
            const isTikTokDirect = job.platform === "TIKTOK" && parsedOpts.mode === "DIRECT_POST";

            return (
              <div key={job.id} className="row-interactive p-5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    {thumbPath && (
                      <div
                        className={
                          isLandscape
                            ? "media-frame h-12 w-20 shrink-0 rounded-base border-2 border-border"
                            : "media-frame h-16 w-10 shrink-0 rounded-base border-2 border-border"
                        }
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/media/stream/${thumbPath}`}
                          alt=""
                          loading={idx === 0 ? "eager" : "lazy"}
                          fetchPriority={idx === 0 ? "high" : undefined}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <PlatformBadge platform={job.platform} durationMs={job.video.durationMs} />
                        <PublishStatusBadge status={job.status} />
                        <span className="tabular-num font-mono text-xs font-bold text-foreground">
                          {formatJakartaDateTime(job.scheduledAtUtc)}
                        </span>
                      </div>
                      <h2 className="text-sm font-bold text-foreground">
                        <Link
                          href={`/analytics/${job.video.id}`}
                          className="underline-offset-4 hover:underline"
                        >
                          {job.displayTitle ||
                            job.title ||
                            job.video.sourceProjectSlug ||
                            job.video.originalName}
                        </Link>
                      </h2>
                      <p className="line-clamp-2 text-xs text-muted-foreground whitespace-pre-line max-w-[65ch]">
                        {job.caption}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="xs"
                      variant="neutral"
                      onClick={() => copyText(fullCaption, "Caption")}
                      className="cursor-pointer font-bold"
                    >
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Copy caption</span>
                    </Button>

                    {job.pinnedComment && (
                      <Button
                        size="xs"
                        variant="neutral"
                        onClick={() => copyText(job.pinnedComment!, "Pinned comment")}
                        className="cursor-pointer font-bold"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        <span>Pinned</span>
                      </Button>
                    )}

                    {job.publishedUrl && (
                      <Button
                        size="xs"
                        variant="neutral"
                        nativeButton={false}
                        render={
                          <a href={job.publishedUrl} target="_blank" rel="noreferrer" />
                        }
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        <span>Open post</span>
                      </Button>
                    )}

                    {job.platform === "TIKTOK" &&
                      (job.status === "ACTION_REQUIRED" || !job.accountId) && (
                        <>
                          <Button
                            size="xs"
                            variant="neutral"
                            nativeButton={false}
                            render={
                              <a
                                href="https://www.tiktok.com/tiktokstudio/upload"
                                target="_blank"
                                rel="noreferrer"
                              />
                            }
                          >
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                            <span>TikTok Studio</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => {
                              setCompleteJob(job);
                              setPublishedUrl("");
                            }}
                            className="cursor-pointer font-bold"
                          >
                            <CheckCircle2 className="size-3.5" aria-hidden="true" />
                            <span>Mark published</span>
                          </Button>
                        </>
                      )}

                    {job.status === "SCHEDULED" && (
                      <>
                        <Button
                          type="button"
                          size="xs"
                          variant="default"
                          disabled={publishingNowId === job.id}
                          onClick={() => handlePublishNow(job)}
                          className="cursor-pointer font-bold"
                        >
                          <Zap className="size-3.5" aria-hidden="true" />
                          <span>
                            {publishingNowId === job.id
                              ? "Starting…"
                              : job.platform === "TIKTOK" && !isTikTokDirect
                                ? "Send to Inbox"
                                : "Publish now"}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="neutral"
                          onClick={() => openReschedule(job)}
                          className="cursor-pointer font-bold"
                        >
                          <CalendarClock className="size-3.5" aria-hidden="true" />
                          <span>Reschedule</span>
                        </Button>
                      </>
                    )}

                    {job.status === "PLATFORM_SCHEDULED" &&
                      (job.platform === "YOUTUBE" || job.platform === "FACEBOOK") &&
                      job.remotePostId && (
                        <RemoteMetadataButton
                          jobId={job.id}
                          platform={job.platform}
                          initialTitle={job.title ?? job.displayTitle ?? null}
                          initialCaption={job.caption}
                          initialTags={
                            job.platform === "YOUTUBE" && Array.isArray(parsedOpts.tags)
                              ? parsedOpts.tags.filter(
                                  (t): t is string => typeof t === "string" && t.trim().length > 0
                                )
                              : []
                          }
                          initialThumbnailPath={job.selectedThumbnailPath ?? null}
                          kitDraft={job.kitDraft ?? null}
                          hasLocalThumbnail={Boolean(
                            job.selectedThumbnailPath ||
                              job.video.thumbnail16x9Path ||
                              job.video.thumbnail9x16Path
                          )}
                          buttonLabel="Edit live"
                          onUpdated={(next) => {
                            setJobs((prev) =>
                              prev.map((j) => {
                                if (j.id !== job.id) return j;
                                let mergedOpts = j.platformOptionsJson;
                                if (next.tags !== undefined || next.thumbnailPath) {
                                  try {
                                    const current = j.platformOptionsJson
                                      ? (JSON.parse(j.platformOptionsJson) as Record<string, unknown>)
                                      : {};
                                    mergedOpts = JSON.stringify({
                                      ...current,
                                      ...(next.tags !== undefined ? { tags: next.tags } : {}),
                                      ...(next.thumbnailPath
                                        ? { thumbnailPath: next.thumbnailPath }
                                        : {}),
                                    });
                                  } catch {
                                    // keep existing options JSON on parse error
                                  }
                                }
                                return {
                                  ...j,
                                  title: next.title,
                                  displayTitle: next.title || j.displayTitle,
                                  caption: next.caption,
                                  platformOptionsJson: mergedOpts,
                                  ...(next.thumbnailPath
                                    ? { selectedThumbnailPath: next.thumbnailPath }
                                    : {}),
                                };
                              })
                            );
                          }}
                        />
                      )}

                    {job.status === "PLATFORM_SCHEDULED" && job.platform === "YOUTUBE" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={publishingNowId === job.id}
                        onClick={() => handlePublishNow(job)}
                        className="cursor-pointer font-bold"
                      >
                        <Zap className="size-3.5" aria-hidden="true" />
                        <span>{publishingNowId === job.id ? "Publishing…" : "Publish now"}</span>
                      </Button>
                    )}

                    {job.status === "PLATFORM_SCHEDULED" && job.platform === "FACEBOOK" && (
                      <Button
                        size="xs"
                        variant="neutral"
                        nativeButton={false}
                        render={
                          <a
                            href="https://business.facebook.com/latest/content_calendar"
                            target="_blank"
                            rel="noreferrer"
                            title="Meta Reels API requires publishing scheduled Reels early inside Meta Business Suite Planner; click Sync status here afterward"
                          />
                        }
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        <span>Business Suite</span>
                      </Button>
                    )}

                    {(job.status === "SCHEDULED" ||
                      job.status === "READY" ||
                      job.status === "FAILED" ||
                      job.status === "RETRY_WAIT" ||
                      job.status === "ACTION_REQUIRED") && (
                      <Button
                        type="button"
                        size="xs"
                        variant="neutral"
                        onClick={() => openEditDialog(job)}
                        className="cursor-pointer font-bold"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                    )}

                    {(job.status === "FAILED" || job.status === "RETRY_WAIT") && (
                      <Button
                        size="xs"
                        variant="neutral"
                        disabled={retryingJobId === job.id}
                        onClick={() => handleRetry(job.id)}
                        className="cursor-pointer font-bold"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        <span>
                          {retryingJobId === job.id
                            ? "Retrying…"
                            : job.status === "RETRY_WAIT"
                              ? "Retry now"
                              : "Retry"}
                        </span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="icon-xs"
                      variant="neutral"
                      disabled={job.status === "PROCESSING"}
                      title={
                        job.status === "PROCESSING"
                          ? "Cannot cancel while upload is in progress"
                          : "Cancel job"
                      }
                      onClick={() => setCancelTarget(job)}
                      aria-label="Cancel job"
                      className="cursor-pointer"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {/* Per-Job Neobrutalism Progress Bar */}
                <div className="space-y-1">
                  <Progress value={prog.value}>
                    <ProgressLabel className="text-xs font-bold text-foreground">
                      {prog.label}
                    </ProgressLabel>
                    <ProgressValue className="text-xs font-mono font-bold text-foreground" />
                  </Progress>
                  {prog.detailParts.length > 0 && (
                    <div className="tabular-num font-mono flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                      {prog.detailParts.map((part, partIdx) => (
                        <span key={partIdx}>{part}</span>
                      ))}
                    </div>
                  )}
                </div>

                {job.lastErrorMessage && (
                  <p className="pill-error rounded-base px-3 py-2 text-xs font-bold">
                    {job.lastErrorMessage}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(completeJob)} onOpenChange={(o) => !o && setCompleteJob(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark job as published</DialogTitle>
            <DialogDescription>
              Optionally save the published post URL for your history log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="pub-url" className="text-xs font-bold">
              Published URL (optional)
            </Label>
            <Input
              id="pub-url"
              placeholder="https://www.tiktok.com/@username/video/..."
              value={publishedUrl}
              onChange={(e) => setPublishedUrl(e.target.value)}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="neutral"
              onClick={() => setCompleteJob(null)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button onClick={handleMarkPublished} className="cursor-pointer font-bold">
              Save &amp; complete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(rescheduleTarget)}
        onOpenChange={(o) => !o && setRescheduleTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reschedule job (WIB)</DialogTitle>
            <DialogDescription>
              Pick a new local worker upload time for{" "}
              <strong>
                {rescheduleTarget?.title ||
                  rescheduleTarget?.video.sourceProjectSlug ||
                  rescheduleTarget?.video.originalName}
              </strong>
              .
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="reschedule-wib" className="text-xs font-bold">
              New publish time (Asia/Jakarta)
            </Label>
            <Input
              id="reschedule-wib"
              type="datetime-local"
              value={rescheduleWib}
              onChange={(e) => setRescheduleWib(e.target.value)}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="neutral"
              onClick={() => setRescheduleTarget(null)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={savingReschedule || !rescheduleWib}
              onClick={handleSaveReschedule}
              className="cursor-pointer font-bold"
            >
              {savingReschedule ? "Saving…" : "Save schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editTarget)} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit queued job</DialogTitle>
            <DialogDescription>
              Update metadata for{" "}
              <strong>
                {editTarget?.video.sourceProjectSlug || editTarget?.video.originalName}
              </strong>{" "}
              ({editTarget?.platform}).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {(editTarget?.platform === "YOUTUBE" || editTarget?.platform === "FACEBOOK") && (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <Label htmlFor="edit-job-title" className="text-xs font-bold">
                    Title
                  </Label>
                  <span
                    className={
                      editTitle.length > (editTarget.platform === "YOUTUBE" ? 100 : 255)
                        ? "tabular-num font-mono text-xs font-bold text-destructive"
                        : "tabular-num font-mono text-xs text-muted-foreground"
                    }
                  >
                    {editTitle.length} / {editTarget.platform === "YOUTUBE" ? 100 : 255}
                  </span>
                </div>
                <Input
                  id="edit-job-title"
                  value={editTitle}
                  aria-invalid={
                    editTitle.length > (editTarget.platform === "YOUTUBE" ? 100 : 255)
                  }
                  onChange={(e) => setEditTitle(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <Label htmlFor="edit-job-caption" className="text-xs font-bold">
                  Caption / Description
                </Label>
                <span
                  className={
                    editCaption.length > (editTarget?.platform === "YOUTUBE" ? 5000 : 2200)
                      ? "tabular-num font-mono text-xs font-bold text-destructive"
                      : "tabular-num font-mono text-xs text-muted-foreground"
                  }
                >
                  {editCaption.length} / {editTarget?.platform === "YOUTUBE" ? 5000 : 2200}
                </span>
              </div>
              <Textarea
                id="edit-job-caption"
                rows={4}
                value={editCaption}
                aria-invalid={
                  editCaption.length > (editTarget?.platform === "YOUTUBE" ? 5000 : 2200)
                }
                onChange={(e) => setEditCaption(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-job-pinned" className="text-xs font-bold">
                First / Pinned comment (optional)
              </Label>
              <Textarea
                id="edit-job-pinned"
                rows={2}
                value={editPinnedComment}
                onChange={(e) => setEditPinnedComment(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-job-schedule" className="text-xs font-bold">
                Scheduled time (Asia/Jakarta)
              </Label>
              <Input
                id="edit-job-schedule"
                type="datetime-local"
                value={editScheduledWib}
                onChange={(e) => setEditScheduledWib(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="neutral"
              onClick={() => setEditTarget(null)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={savingEdit || !editCaption.trim()}
              onClick={handleSaveEdit}
              className="cursor-pointer font-bold"
            >
              {savingEdit ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel scheduled job?</AlertDialogTitle>
            <AlertDialogDescription>
              This marks{" "}
              <strong>
                {cancelTarget?.title ||
                  cancelTarget?.video.sourceProjectSlug ||
                  cancelTarget?.video.originalName}
              </strong>{" "}
              ({cancelTarget?.platform}) as cancelled and removes it from the active queue.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Keep job</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmCancel}
              className="cursor-pointer bg-destructive text-destructive-foreground"
            >
              Cancel job
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
