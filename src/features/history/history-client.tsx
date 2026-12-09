"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CheckSquare,
  ExternalLink,
  Film,
  History as HistoryIcon,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatJakartaDateTime } from "@/lib/time";
import { MetadataDiffBlocks } from "./metadata-diff-blocks";
import {
  computeMetadataDiff,
  isKitDriftActionable,
  type KitMetadataDraft,
  type MetadataChangelogEntry,
  type MetadataFieldKey,
} from "./metadata-sync";
import { RemoteMetadataButton } from "./remote-metadata-button";
import { TikTokUrlButton } from "./tiktok-url-button";

export type HistoryJobItem = {
  id: string;
  videoId?: string;
  platform: string;
  status: string;
  lastErrorMessage?: string | null;
  title: string | null;
  displayTitle: string;
  caption: string;
  remotePostId: string | null;
  publishedUrl: string | null;
  effectiveDateIso: string;
  sourceProjectSlug: string | null;
  durationMs: number | null;
  isLandscape?: boolean;
  thumbnailPath: string | null;
  selectedThumbnailPath?: string | null;
  hasLocalThumbnail: boolean;
  youtubeTags: string[];
  kitDraft: KitMetadataDraft | null;
  kitUpdatedAtIso?: string | null;
  metadataUpdatedAtIso?: string | null;
  changelog: MetadataChangelogEntry[];
  tikTokModeBadge: { label: string; title: string } | null;
  commentBadge: { label: string; cls: string; muted?: boolean; title?: string } | null;
  fbStoryBadge: { label: string; cls: string; muted?: boolean; title?: string } | null;
};

type BatchSyncSnapshotItem = {
  id: string;
  platform: string;
  durationMs: number | null;
  displayTitle: string;
  changedFields: MetadataFieldKey[];
  titleDiff: { before: string; after: string } | null;
  captionDiff: { before: string; after: string } | null;
  tagsDiff: { before: string[]; after: string[] } | null;
  status: "pending" | "syncing" | "ok" | "failed";
  error?: string;
};

type PlatformTab = "ALL" | "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "TIKTOK";
type StatusFilter = "ALL" | "PUBLISHED" | "PLATFORM_SCHEDULED" | "DRIFT" | "FAILED" | "CANCELLED";

const PLATFORM_TABS: Array<{ id: PlatformTab; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "YOUTUBE", label: "YouTube" },
  { id: "FACEBOOK", label: "Facebook" },
  { id: "INSTAGRAM", label: "Instagram" },
  { id: "TIKTOK", label: "TikTok" },
];

export function HistoryClient({
  initialJobs,
  totalCount,
  initialStatusFilter = "ALL",
  initialSearch = "",
}: {
  initialJobs: HistoryJobItem[];
  totalCount?: number;
  initialStatusFilter?: StatusFilter;
  initialSearch?: string;
}) {
  const router = useRouter();
  const [jobs, setJobs] = useState<HistoryJobItem[]>(initialJobs);
  const [platformTab, setPlatformTab] = useState<PlatformTab>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatusFilter);
  const [prevStatusParam, setPrevStatusParam] = useState<StatusFilter>(initialStatusFilter);
  if (initialStatusFilter !== prevStatusParam) {
    setPrevStatusParam(initialStatusFilter);
    setStatusFilter(initialStatusFilter);
  }
  const [search, setSearch] = useState(initialSearch);
  const [prevInitialSearch, setPrevInitialSearch] = useState(initialSearch);
  if (initialSearch !== prevInitialSearch) {
    setPrevInitialSearch(initialSearch);
    setSearch(initialSearch);
  }
  const [syncingKits, setSyncingKits] = useState(false);
  const [changelogTarget, setChangelogTarget] = useState<HistoryJobItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkSyncOpen, setBulkSyncOpen] = useState(false);
  const [bulkReuploadThumb, setBulkReuploadThumb] = useState(false);
  const [bulkSyncSnapshot, setBulkSyncSnapshot] = useState<BatchSyncSnapshotItem[] | null>(null);
  const [bulkSyncProgress, setBulkSyncProgress] = useState<{
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    currentTitle: string;
  } | null>(null);
  const [bulkRetrying, setBulkRetrying] = useState(false);
  const [retryingRowId, setRetryingRowId] = useState<string | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Sync local state when server re-renders after router.refresh()
  const [prevInitial, setPrevInitial] = useState(initialJobs);
  if (initialJobs !== prevInitial) {
    setPrevInitial(initialJobs);
    setJobs(initialJobs);
  }

  const enriched = useMemo(() => {
    return jobs.map((job) => {
      const canRemoteEdit =
        (job.platform === "YOUTUBE" || job.platform === "FACEBOOK") &&
        Boolean(job.remotePostId) &&
        (job.status === "PUBLISHED" || job.status === "PLATFORM_SCHEDULED");

      const rawKitDiff =
        canRemoteEdit && job.kitDraft
          ? computeMetadataDiff(
              {
                title: job.title ?? job.displayTitle,
                caption: job.caption,
                tags: job.youtubeTags,
              },
              job.kitDraft,
              job.platform as "YOUTUBE" | "FACEBOOK"
            )
          : null;
      const kitDiff = isKitDriftActionable(rawKitDiff, {
        metadataUpdatedAtIso: job.metadataUpdatedAtIso,
        kitUpdatedAtIso: job.kitUpdatedAtIso,
      })
        ? rawKitDiff
        : null;

      return { job, canRemoteEdit, kitDiff };
    });
  }, [jobs]);

  const platformCounts = useMemo(() => {
    const counts: Record<PlatformTab, number> = {
      ALL: enriched.length,
      YOUTUBE: 0,
      FACEBOOK: 0,
      INSTAGRAM: 0,
      TIKTOK: 0,
    };
    for (const { job } of enriched) {
      if (job.platform in counts) {
        counts[job.platform as PlatformTab] += 1;
      }
    }
    return counts;
  }, [enriched]);

  const driftCount = useMemo(
    () =>
      enriched.filter(
        ({ job, kitDiff }) =>
          (platformTab === "ALL" || job.platform === platformTab) && Boolean(kitDiff?.hasChanges)
      ).length,
    [enriched, platformTab]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ job, kitDiff }) => {
      if (platformTab !== "ALL" && job.platform !== platformTab) return false;
      if (statusFilter === "PUBLISHED" && job.status !== "PUBLISHED") return false;
      if (statusFilter === "PLATFORM_SCHEDULED" && job.status !== "PLATFORM_SCHEDULED")
        return false;
      if (statusFilter === "FAILED" && job.status !== "FAILED") return false;
      if (statusFilter === "CANCELLED" && job.status !== "CANCELLED") return false;
      if (statusFilter === "DRIFT" && !kitDiff?.hasChanges) return false;
      if (!q) return true;
      return (
        job.displayTitle.toLowerCase().includes(q) ||
        (job.sourceProjectSlug ?? "").toLowerCase().includes(q) ||
        job.caption.toLowerCase().includes(q)
      );
    });
  }, [enriched, platformTab, statusFilter, search]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEntries = useMemo(
    () => enriched.filter(({ job }) => selectedSet.has(job.id)),
    [enriched, selectedSet]
  );
  const selectedDriftEntries = useMemo(
    () => selectedEntries.filter(({ canRemoteEdit, kitDiff }) => canRemoteEdit && kitDiff?.hasChanges),
    [selectedEntries]
  );
  const selectedFailedEntries = useMemo(
    () => selectedEntries.filter(({ job }) => job.status === "FAILED"),
    [selectedEntries]
  );
  const allVisibleSelected =
    filtered.length > 0 && filtered.every(({ job }) => selectedSet.has(job.id));

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAllVisible() {
    const visibleIds = filtered.map(({ job }) => job.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  function selectAllDrifted() {
    const driftedIds = enriched
      .filter(
        ({ job, kitDiff }) =>
          (platformTab === "ALL" || job.platform === platformTab) && Boolean(kitDiff?.hasChanges)
      )
      .map(({ job }) => job.id);
    if (driftedIds.length === 0) return;
    setSelectedIds(driftedIds);
    setStatusFilter("DRIFT");
  }

  async function handleBulkSyncConfirm() {
    const targets = selectedDriftEntries;
    if (targets.length === 0) return;

    const initialSnapshot: BatchSyncSnapshotItem[] = targets.map(({ job, kitDiff }) => ({
      id: job.id,
      platform: job.platform,
      durationMs: job.durationMs,
      displayTitle: job.displayTitle,
      changedFields: kitDiff?.changedFields ?? [],
      titleDiff: kitDiff?.title.changed
        ? { before: kitDiff.title.before, after: kitDiff.title.after }
        : null,
      captionDiff: kitDiff?.caption.changed
        ? { before: kitDiff.caption.before, after: kitDiff.caption.after }
        : null,
      tagsDiff: kitDiff?.tags.changed
        ? { before: kitDiff.tags.before, after: kitDiff.tags.after }
        : null,
      status: "pending",
    }));
    setBulkSyncSnapshot(initialSnapshot);
    setBulkSyncProgress({
      done: 0,
      total: targets.length,
      succeeded: 0,
      failed: 0,
      currentTitle: targets[0].job.displayTitle,
    });

    const patchSnapshot = (
      jobId: string,
      patch: Partial<Pick<BatchSyncSnapshotItem, "status" | "error">>
    ) => {
      setBulkSyncSnapshot((prev) =>
        prev ? prev.map((it) => (it.id === jobId ? { ...it, ...patch } : it)) : prev
      );
    };

    let succeeded = 0;
    let failed = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        const { job, kitDiff } = targets[i];
        patchSnapshot(job.id, { status: "syncing" });
        setBulkSyncProgress({
          done: i,
          total: targets.length,
          succeeded,
          failed,
          currentTitle: job.displayTitle,
        });
        const draft = job.kitDraft;
        if (!draft) {
          failed += 1;
          patchSnapshot(job.id, { status: "failed", error: "Local kit draft missing." });
          setBulkSyncProgress({
            done: i + 1,
            total: targets.length,
            succeeded,
            failed,
            currentTitle: job.displayTitle,
          });
          continue;
        }
        const syncedTitle = kitDiff?.title.after || draft.title || null;
        try {
          const isYouTube = job.platform === "YOUTUBE";
          const res = await fetch(`/api/jobs/${job.id}/remote-metadata`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: syncedTitle,
              caption: draft.caption,
              source: "kit_sync",
              ...(isYouTube
                ? {
                    tags: draft.tags,
                    reuploadThumbnail: bulkReuploadThumb && job.hasLocalThumbnail,
                  }
                : {}),
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            changelogEntry?: MetadataChangelogEntry;
          };
          if (res.ok) {
            succeeded += 1;
            patchSnapshot(job.id, { status: "ok" });
            const entryUpdate = {
              title: syncedTitle,
              caption: draft.caption,
              ...(isYouTube ? { tags: draft.tags } : {}),
              changelogEntry: data.changelogEntry,
            };
            setJobs((prev) =>
              prev.map((item) =>
                item.id === job.id
                  ? {
                      ...item,
                      title: entryUpdate.title,
                      displayTitle: entryUpdate.title || item.displayTitle,
                      caption: entryUpdate.caption,
                      youtubeTags: entryUpdate.tags ?? item.youtubeTags,
                      metadataUpdatedAtIso:
                        entryUpdate.changelogEntry?.updatedAt ?? new Date().toISOString(),
                      changelog: entryUpdate.changelogEntry
                        ? [entryUpdate.changelogEntry, ...item.changelog]
                        : item.changelog,
                    }
                  : item
              )
            );
          } else {
            failed += 1;
            patchSnapshot(job.id, {
              status: "failed",
              error: data.error || `Request failed (HTTP ${res.status}).`,
            });
          }
        } catch (err) {
          failed += 1;
          patchSnapshot(job.id, {
            status: "failed",
            error: err instanceof Error ? err.message : "Network request failed.",
          });
        }
        setBulkSyncProgress({
          done: i + 1,
          total: targets.length,
          succeeded,
          failed,
          currentTitle: job.displayTitle,
        });
      }

      if (failed === 0) {
        toast.success(`Synced ${succeeded} live post${succeeded === 1 ? "" : "s"} from local kits.`);
        setBulkSyncOpen(false);
        setBulkSyncSnapshot(null);
        setSelectedIds([]);
      } else {
        toast.warning(`Synced ${succeeded}/${targets.length} posts (${failed} failed).`);
        setBulkSyncOpen(true);
      }
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } finally {
      setBulkSyncProgress(null);
    }
  }

  async function handleBulkRetryFailed() {
    const targets = selectedFailedEntries;
    if (targets.length === 0) return;

    setBulkRetrying(true);
    let requeued = 0;
    try {
      const results = await Promise.all(
        targets.map(async ({ job }) => {
          const res = await fetch(`/api/jobs/${job.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "READY" }),
          });
          return res.ok ? job.id : null;
        })
      );
      const okIds = new Set(results.filter((id): id is string => Boolean(id)));
      requeued = okIds.size;
      if (requeued > 0) {
        setJobs((prev) => prev.filter((j) => !okIds.has(j.id)));
        setSelectedIds((prev) => prev.filter((id) => !okIds.has(id)));
        toast.success(
          `Moved ${requeued} failed job${requeued === 1 ? "" : "s"} back to active queue.`
        );
        window.dispatchEvent(new Event("hubz:notifications-refresh"));
        router.refresh();
      } else {
        toast.error("Failed to requeue selected jobs.");
      }
    } catch {
      toast.error("Network error while retrying failed jobs.");
    } finally {
      setBulkRetrying(false);
    }
  }

  async function handleRetryRow(job: HistoryJobItem) {
    setRetryingRowId(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "READY" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to retry job.");
        return;
      }
      setJobs((prev) => prev.filter((j) => j.id !== job.id));
      setSelectedIds((prev) => prev.filter((id) => id !== job.id));
      toast.success("Moved job back to active queue.");
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while retrying job.");
    } finally {
      setRetryingRowId(null);
    }
  }

  async function handleBulkDeleteConfirm() {
    const idsToDelete = selectedEntries.map(({ job }) => job.id);
    if (idsToDelete.length === 0) return;

    setBulkDeleting(true);
    try {
      const results = await Promise.all(
        idsToDelete.map(async (id) => {
          const res = await fetch(`/api/jobs/${id}`, { method: "DELETE" });
          return res.ok ? id : null;
        })
      );
      const deletedSet = new Set(results.filter((id): id is string => Boolean(id)));
      if (deletedSet.size > 0) {
        setJobs((prev) => prev.filter((j) => !deletedSet.has(j.id)));
        setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
        toast.success(
          `Deleted ${deletedSet.size} history record${deletedSet.size === 1 ? "" : "s"}.`
        );
        setBulkDeleteOpen(false);
        window.dispatchEvent(new Event("hubz:notifications-refresh"));
        router.refresh();
      } else {
        toast.error("Failed to delete selected history records.");
      }
    } catch {
      toast.error("Network error while deleting history records.");
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleRefreshLocalKits() {
    setSyncingKits(true);
    try {
      const res = await fetch("/api/hubz-import", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        updated?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to refresh local kits.");
        return;
      }
      toast.success(
        (data.updated ?? 0) > 0
          ? `Refreshed ${data.updated} updated kit${data.updated === 1 ? "" : "s"} from disk.`
          : "All local kits are already up to date."
      );
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while refreshing local kits.");
    } finally {
      setSyncingKits(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Publish history
          </h1>
          <p className="text-sm text-muted-foreground">
            Track published posts per platform, sync live metadata against updated local kits, and
            inspect per-post change history.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="neutral"
          disabled={syncingKits}
          onClick={handleRefreshLocalKits}
          className="cursor-pointer font-bold"
        >
          <RefreshCw
            className={syncingKits ? "size-3.5 animate-spin" : "size-3.5"}
            aria-hidden="true"
          />
          <span>{syncingKits ? "Checking kits…" : "Check kit updates"}</span>
        </Button>
      </div>

      {/* Background Batch Sync Progress Banner (visible when popup is hidden) */}
      {bulkSyncProgress && !bulkSyncOpen && (
        <div
          role="status"
          aria-live="polite"
          className="neo-card space-y-2.5 px-4 py-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <RefreshCw className="size-3.5 shrink-0 animate-spin text-foreground" aria-hidden="true" />
              <span className="font-heading font-bold text-foreground">
                Syncing live posts ({bulkSyncProgress.done} / {bulkSyncProgress.total})
              </span>
              <span className="truncate text-muted-foreground max-w-[36ch]">
                {bulkSyncProgress.currentTitle}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="tabular-num font-mono text-[11px] font-bold text-muted-foreground">
                {bulkSyncProgress.succeeded} ok
                {bulkSyncProgress.failed > 0 ? `, ${bulkSyncProgress.failed} failed` : ""}
              </span>
              <Button
                type="button"
                size="xs"
                variant="neutral"
                onClick={() => setBulkSyncOpen(true)}
                className="cursor-pointer font-bold"
              >
                Show details
              </Button>
            </div>
          </div>
          <div className="meter-track">
            <span
              className="meter-fill-primary transition-[width] duration-200"
              style={{
                width: `${Math.max(
                  6,
                  Math.round((bulkSyncProgress.done / Math.max(1, bulkSyncProgress.total)) * 100)
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Platform Tabs + Status Filters + Search */}
      <div className="neo-card divide-y-2 divide-border overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div
            role="tablist"
            aria-label="Filter history by platform"
            className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-background p-0.5 gap-0.5"
          >
            {PLATFORM_TABS.map((tab) => {
              const active = platformTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPlatformTab(tab.id)}
                  className={
                    active
                      ? "h-8 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                      : "h-8 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                  }
                >
                  {tab.label}{" "}
                  <span className="tabular-num font-mono opacity-75">
                    ({platformCounts[tab.id]})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-64 max-w-full">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, slug, caption…"
              aria-label="Search publish history"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-background/50 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "ALL", label: "All" },
                { id: "PUBLISHED", label: "Published" },
                { id: "PLATFORM_SCHEDULED", label: "Scheduled" },
                { id: "DRIFT", label: "Needs sync" },
                { id: "FAILED", label: "Failed" },
                { id: "CANCELLED", label: "Cancelled" },
              ] as const
            ).map((pill) => {
              const active = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(pill.id)}
                  className={
                    active
                      ? "inline-flex h-7 items-center gap-1.5 rounded-base border-2 border-border bg-main px-2.5 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                      : "inline-flex h-7 items-center gap-1.5 rounded-base border border-border bg-secondary-background px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer whitespace-nowrap"
                  }
                >
                  <span>{pill.label}</span>
                  {pill.id === "DRIFT" && driftCount > 0 && (
                    <span
                      className={
                        active
                          ? "tabular-num font-mono text-[10px] font-bold opacity-85"
                          : "tabular-num rounded-base bg-foreground px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-background"
                      }
                    >
                      {driftCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {driftCount > 0 && (
            <Button
              type="button"
              size="xs"
              variant="neutral"
              onClick={selectAllDrifted}
              className="cursor-pointer font-bold"
            >
              <CheckSquare className="size-3" aria-hidden="true" />
              <span>Select needs sync ({driftCount})</span>
            </Button>
          )}
        </div>

        {/* High-contrast Bulk Action Strip (appears cleanly inside the control bar when rows are selected) */}
        {selectedEntries.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-foreground px-4 py-2.5 text-background">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="tabular-num font-heading font-bold">
                {selectedEntries.length} selected
              </span>
              {selectedDriftEntries.length > 0 && (
                <span className="rounded-base border border-background/30 px-2 py-0.5 text-[11px] font-medium">
                  {selectedDriftEntries.length} ready to sync
                </span>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="inline-flex items-center gap-1 text-[11px] font-bold underline underline-offset-4 opacity-80 hover:opacity-100 cursor-pointer"
              >
                <X className="size-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedDriftEntries.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  onClick={() => {
                    setBulkReuploadThumb(false);
                    setBulkSyncSnapshot(null);
                    setBulkSyncOpen(true);
                  }}
                  className="cursor-pointer font-bold"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>Sync changes ({selectedDriftEntries.length})</span>
                </Button>
              )}

              {selectedFailedEntries.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  disabled={bulkRetrying}
                  onClick={handleBulkRetryFailed}
                  className="cursor-pointer font-bold"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>
                    {bulkRetrying
                      ? "Requeuing…"
                      : `Retry failed (${selectedFailedEntries.length})`}
                  </span>
                </Button>
              )}

              <Button
                type="button"
                size="xs"
                variant="neutral"
                onClick={() => setBulkDeleteOpen(true)}
                className="cursor-pointer font-bold text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>Delete ({selectedEntries.length})</span>
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* History Table */}
      <section className="neo-card overflow-hidden">
        {jobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
            <h2 className="text-base font-bold text-foreground">
              No publish history recorded yet
            </h2>
            <p className="max-w-[44ch] text-xs text-muted-foreground">
              Completed, platform-scheduled, failed, or cancelled dispatches will appear here once
              you queue videos.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
                <Send className="size-3.5" aria-hidden="true" />
                <span>Open batch compose</span>
              </Button>
              <Button
                size="sm"
                variant="neutral"
                nativeButton={false}
                render={<Link href="/queue" />}
              >
                <span>View active queue</span>
              </Button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 p-10 text-center">
            <p className="text-sm font-bold text-foreground">No history items match this filter</p>
            <p className="text-xs text-muted-foreground">
              Switch tabs or clear your search to view other publish records.
            </p>
            <Button
              type="button"
              size="xs"
              variant="neutral"
              onClick={() => {
                setPlatformTab("ALL");
                setStatusFilter("ALL");
                setSearch("");
              }}
              className="cursor-pointer font-bold"
            >
              Reset filters
            </Button>
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <Table className="border-0">
              <TableHeader>
                <TableRow className="table-head-wash">
                  <TableHead className="w-10 px-3">
                    <Checkbox
                      checked={allVisibleSelected}
                      onCheckedChange={toggleSelectAllVisible}
                      aria-label="Select all visible history rows"
                    />
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Video / title
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Platform
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground whitespace-nowrap">
                    Published / Scheduled (WIB)
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">Status</TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Revisions
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map(({ job, canRemoteEdit, kitDiff }) => {
                  const rowSelected = selectedSet.has(job.id);
                  return (
                  <TableRow
                    key={job.id}
                    className={
                      rowSelected
                        ? "row-interactive bg-accent/70"
                        : "row-interactive bg-secondary-background"
                    }
                  >
                    <TableCell className="w-10 px-3 py-3">
                      <Checkbox
                        checked={rowSelected}
                        onCheckedChange={() => toggleRowSelection(job.id)}
                        aria-label={`Select ${job.displayTitle}`}
                      />
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={
                            job.isLandscape
                              ? "media-frame h-9 w-16 shrink-0 rounded-base border-2 border-border"
                              : "media-frame h-10 w-7 shrink-0 rounded-base border-2 border-border"
                          }
                        >
                          {job.thumbnailPath ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`/api/media/stream/${job.thumbnailPath}`}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center">
                              <Film
                                className="size-3.5 text-muted-foreground"
                                aria-hidden="true"
                              />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          {job.videoId ? (
                            <Link
                              href={`/analytics/${job.videoId}`}
                              title={job.displayTitle}
                              className="block truncate font-bold text-foreground max-w-[220px] xl:max-w-[380px] underline-offset-4 hover:underline"
                            >
                              {job.displayTitle}
                            </Link>
                          ) : (
                            <div
                              title={job.displayTitle}
                              className="truncate font-bold text-foreground max-w-[220px] xl:max-w-[380px]"
                            >
                              {job.displayTitle}
                            </div>
                          )}
                          {job.sourceProjectSlug && (
                            <div className="truncate font-mono text-[11px] text-muted-foreground max-w-[220px] xl:max-w-[380px]">
                              {job.sourceProjectSlug}
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="py-3">
                      <PlatformBadge platform={job.platform} durationMs={job.durationMs} />
                    </TableCell>

                    <TableCell className="tabular-num font-mono py-3 text-xs font-bold text-foreground whitespace-nowrap">
                      {formatJakartaDateTime(job.effectiveDateIso)}
                    </TableCell>

                    <TableCell className="py-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PublishStatusBadge status={job.status} />

                          {kitDiff?.hasChanges && (
                            <span
                              title={`Updated local kit fields: ${kitDiff.changedFields.join(", ")}`}
                              className="pill-info rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                            >
                              Needs sync
                            </span>
                          )}

                          {job.tikTokModeBadge && (
                            <span
                              title={job.tikTokModeBadge.title}
                              className="pill-neutral rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                            >
                              {job.tikTokModeBadge.label}
                            </span>
                          )}
                        </div>

                        {(job.commentBadge || job.fbStoryBadge) && (
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                            {job.commentBadge && (
                              <span
                                title={job.commentBadge.title}
                                className={
                                  job.commentBadge.cls === "pill-error"
                                    ? "font-bold text-destructive whitespace-nowrap"
                                    : "font-medium whitespace-nowrap"
                                }
                              >
                                {job.commentBadge.label}
                              </span>
                            )}
                            {job.fbStoryBadge && (
                              <span
                                title={job.fbStoryBadge.title}
                                className={
                                  job.fbStoryBadge.cls === "pill-error"
                                    ? "font-bold text-destructive whitespace-nowrap"
                                    : "font-medium whitespace-nowrap"
                                }
                              >
                                {job.fbStoryBadge.label}
                              </span>
                            )}
                          </div>
                        )}

                        {job.status === "FAILED" && job.lastErrorMessage && (
                          <p
                            title={job.lastErrorMessage}
                            className="line-clamp-2 max-w-[30ch] text-[11px] font-medium text-destructive"
                          >
                            {job.lastErrorMessage}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="py-3">
                      {job.changelog.length > 0 ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="neutral"
                          onClick={() => setChangelogTarget(job)}
                          className="cursor-pointer font-bold whitespace-nowrap"
                        >
                          <HistoryIcon className="size-3" aria-hidden="true" />
                          <span>
                            {job.changelog.length}{" "}
                            {job.changelog.length === 1 ? "edit" : "edits"}
                          </span>
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Original</span>
                      )}
                    </TableCell>

                    <TableCell className="py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {job.publishedUrl ? (
                          <>
                            <a
                              href={job.publishedUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-8 items-center gap-1 text-xs font-bold underline decoration-2 underline-offset-4 whitespace-nowrap"
                            >
                              <span>Open post</span>
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                            {job.platform === "TIKTOK" && (
                              <TikTokUrlButton
                                jobId={job.id}
                                videoTitle={job.displayTitle}
                                initialUrl={job.publishedUrl}
                                mode="edit"
                              />
                            )}
                          </>
                        ) : job.platform === "TIKTOK" && job.status === "PUBLISHED" ? (
                          <TikTokUrlButton jobId={job.id} videoTitle={job.displayTitle} />
                        ) : null}

                        {job.status === "FAILED" && (
                          <Button
                            type="button"
                            size="xs"
                            variant="neutral"
                            disabled={retryingRowId === job.id}
                            onClick={() => handleRetryRow(job)}
                            className="cursor-pointer font-bold"
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            <span>{retryingRowId === job.id ? "Retrying…" : "Retry"}</span>
                          </Button>
                        )}

                        {canRemoteEdit && (
                          <RemoteMetadataButton
                            jobId={job.id}
                            platform={job.platform as "YOUTUBE" | "FACEBOOK"}
                            initialTitle={job.title ?? job.displayTitle}
                            initialCaption={job.caption}
                            initialTags={job.youtubeTags}
                            initialThumbnailPath={job.selectedThumbnailPath ?? null}
                            kitDraft={job.kitDraft}
                            autoLoadKitDraft={Boolean(kitDiff?.hasChanges)}
                            hasLocalThumbnail={job.hasLocalThumbnail}
                            buttonLabel={kitDiff?.hasChanges ? "Sync changes" : "Edit"}
                            buttonVariant={kitDiff?.hasChanges ? "default" : "neutral"}
                            onUpdated={(next) => {
                              setJobs((prev) =>
                                prev.map((item) =>
                                  item.id === job.id
                                    ? {
                                        ...item,
                                        title: next.title,
                                        displayTitle: next.title || item.displayTitle,
                                        caption: next.caption,
                                        youtubeTags: next.tags ?? item.youtubeTags,
                                        metadataUpdatedAtIso:
                                          next.changelogEntry?.updatedAt ??
                                          new Date().toISOString(),
                                        ...(next.thumbnailPath
                                          ? {
                                              selectedThumbnailPath: next.thumbnailPath,
                                              thumbnailPath: item.isLandscape
                                                ? next.thumbnailPath
                                                : item.thumbnailPath,
                                            }
                                          : {}),
                                        changelog: next.changelogEntry
                                          ? [next.changelogEntry, ...item.changelog]
                                          : item.changelog,
                                      }
                                    : item
                                )
                              );
                            }}
                          />
                        )}

                        {!job.publishedUrl &&
                          !(job.platform === "TIKTOK" && job.status === "PUBLISHED") &&
                          job.status !== "FAILED" &&
                          !canRemoteEdit && (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {typeof totalCount === "number" && totalCount > jobs.length && (
            <div className="border-t-2 border-border bg-background/50 px-4 py-2 text-xs text-muted-foreground">
              Showing latest <span className="tabular-num font-mono font-bold text-foreground">{jobs.length}</span> of{" "}
              <span className="tabular-num font-mono font-bold text-foreground">{totalCount}</span> history records.
            </div>
          )}
          </>
        )}
      </section>

      {/* Batch Sync Kit to Live Dialog */}
      <Dialog
        open={bulkSyncOpen}
        onOpenChange={(o) => {
          setBulkSyncOpen(o);
          if (!o && !bulkSyncProgress) {
            setBulkSyncSnapshot(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[85vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
          {(() => {
            const displayItems: BatchSyncSnapshotItem[] =
              bulkSyncSnapshot ??
              selectedDriftEntries.map(({ job, kitDiff }) => ({
                id: job.id,
                platform: job.platform,
                durationMs: job.durationMs,
                displayTitle: job.displayTitle,
                changedFields: kitDiff?.changedFields ?? [],
                titleDiff: kitDiff?.title.changed
                  ? { before: kitDiff.title.before, after: kitDiff.title.after }
                  : null,
                captionDiff: kitDiff?.caption.changed
                  ? { before: kitDiff.caption.before, after: kitDiff.caption.after }
                  : null,
                tagsDiff: kitDiff?.tags.changed
                  ? { before: kitDiff.tags.before, after: kitDiff.tags.after }
                  : null,
                status: "pending",
              }));
            const finishedWithResults =
              !bulkSyncProgress &&
              bulkSyncSnapshot !== null &&
              bulkSyncSnapshot.some((it) => it.status === "ok" || it.status === "failed");

            return (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {finishedWithResults
                      ? `Sync results (${displayItems.length})`
                      : `Sync changes to live posts (${displayItems.length})`}
                  </DialogTitle>
                  <DialogDescription>
                    {finishedWithResults
                      ? "Review which posts updated and any errors returned by YouTube or Facebook."
                      : "Review the posts that will be updated from your local kits on YouTube and Facebook. Each update is saved to that post's revision history."}
                  </DialogDescription>
                </DialogHeader>

                <div className="min-w-0 space-y-3 py-2 text-xs">
                  {!finishedWithResults &&
                    selectedDriftEntries.some(
                      ({ job }) => job.platform === "YOUTUBE" && job.hasLocalThumbnail
                    ) && (
                      <label className="flex cursor-pointer items-center gap-2 rounded-base border-2 border-border bg-background px-3 py-2 font-bold text-foreground">
                        <Checkbox
                          checked={bulkReuploadThumb}
                          disabled={Boolean(bulkSyncProgress)}
                          onCheckedChange={(v) => setBulkReuploadThumb(Boolean(v))}
                        />
                        <span>Also re-upload custom thumbnails from local kits (YouTube only)</span>
                      </label>
                    )}

                  <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                    {displayItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-base border-2 border-border bg-background p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <PlatformBadge platform={item.platform} durationMs={item.durationMs} />
                            <span className="truncate font-bold text-foreground">
                              {item.displayTitle}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.status === "syncing" ? (
                              <span className="pill-info inline-flex items-center gap-1 rounded-base px-2 py-0.5 text-[10px] font-bold">
                                <RefreshCw className="size-2.5 animate-spin" aria-hidden="true" />
                                Syncing
                              </span>
                            ) : item.status === "ok" ? (
                              <span className="pill-success rounded-base px-2 py-0.5 text-[10px] font-bold">
                                Synced
                              </span>
                            ) : item.status === "failed" ? (
                              <span className="pill-error rounded-base px-2 py-0.5 text-[10px] font-bold">
                                Failed
                              </span>
                            ) : (
                              <span className="pill-info rounded-base px-2 py-0.5 text-[10px] font-bold">
                                {item.changedFields.join(", ")}
                              </span>
                            )}
                          </div>
                        </div>

                        {item.titleDiff && (
                          <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2 text-[11px]">
                            <div className="min-w-0 rounded-base border border-border border-l-4 border-l-muted-foreground/50 bg-secondary-background/60 px-2.5 py-1.5 text-muted-foreground [overflow-wrap:anywhere]">
                              <span className="block text-[10px] font-bold mb-0.5">Live now</span>
                              {item.titleDiff.before || "(empty)"}
                            </div>
                            <div className="min-w-0 rounded-base border-2 border-border border-l-4 border-l-main bg-secondary-background px-2.5 py-1.5 text-foreground [overflow-wrap:anywhere]">
                              <span className="block text-[10px] font-bold mb-0.5">New draft</span>
                              {item.titleDiff.after || "(empty)"}
                            </div>
                          </div>
                        )}

                        {(item.captionDiff || item.tagsDiff) && (
                          <details className="rounded-base border border-border bg-secondary-background/40 px-2.5 py-1.5">
                            <summary className="cursor-pointer text-[11px] font-bold text-foreground">
                              Preview {[item.captionDiff ? "description" : null, item.tagsDiff ? "tags" : null].filter(Boolean).join(" & ")} changes
                            </summary>
                            <div className="pt-2">
                              <MetadataDiffBlocks
                                beforeLabel="Live now"
                                afterLabel="New draft"
                                caption={item.captionDiff}
                                tags={item.tagsDiff}
                              />
                            </div>
                          </details>
                        )}

                        {!item.titleDiff && !item.captionDiff && !item.tagsDiff && item.changedFields.length > 0 && item.status === "pending" && (
                          <p className="text-[11px] text-muted-foreground">
                            Will update: {item.changedFields.join(", ")}
                          </p>
                        )}

                        {item.error && (
                          <p className="pill-error rounded-base px-2.5 py-1.5 text-[11px] font-bold [overflow-wrap:anywhere]">
                            {item.error}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <DialogFooter className="gap-2">
                  <Button
                    type="button"
                    variant="neutral"
                    onClick={() => {
                      setBulkSyncOpen(false);
                      if (!bulkSyncProgress) setBulkSyncSnapshot(null);
                    }}
                    className="cursor-pointer"
                  >
                    {bulkSyncProgress
                      ? "Run in background"
                      : finishedWithResults
                        ? "Close"
                        : "Cancel"}
                  </Button>
                  {!finishedWithResults && (
                    <Button
                      type="button"
                      disabled={Boolean(bulkSyncProgress) || displayItems.length === 0}
                      onClick={handleBulkSyncConfirm}
                      className="cursor-pointer font-bold"
                    >
                      {bulkSyncProgress
                        ? `Syncing ${bulkSyncProgress.done} / ${bulkSyncProgress.total}…`
                        : `Sync ${displayItems.length} ${displayItems.length === 1 ? "post" : "posts"}`}
                    </Button>
                  )}
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Batch Delete Local History Confirmation */}
      <AlertDialog
        open={bulkDeleteOpen}
        onOpenChange={(o) => {
          if (!bulkDeleting && !o) setBulkDeleteOpen(false);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selectedEntries.length} history record
              {selectedEntries.length === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This removes the selected records from Local Social Publisher only. Live posts already
              published on YouTube, Facebook, Instagram, or TikTok stay untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleting} className="cursor-pointer">
              Keep records
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={bulkDeleting}
              onClick={handleBulkDeleteConfirm}
              className="cursor-pointer bg-destructive text-destructive-foreground"
            >
              {bulkDeleting ? "Deleting…" : "Delete records"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Per-Job Revision History Dialog */}
      <Dialog open={Boolean(changelogTarget)} onOpenChange={(o) => !o && setChangelogTarget(null)}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[85vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Revision history</DialogTitle>
            <DialogDescription>
              Live metadata updates for <strong>{changelogTarget?.displayTitle}</strong>.
            </DialogDescription>
          </DialogHeader>

          {changelogTarget && (
            <div className="space-y-4 py-2">
              {changelogTarget.changelog.map((entry, idx) => (
                <div
                  key={`${entry.updatedAt}-${idx}`}
                  className="rounded-base border-2 border-border bg-background p-4 space-y-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-num font-mono font-bold text-foreground">
                        {formatJakartaDateTime(entry.updatedAt)}
                      </span>
                      <span className="pill-neutral rounded-base px-2 py-0.5 text-[11px] font-bold">
                        {entry.source === "kit_sync" ? "Kit sync" : "Manual edit"}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Updated: {entry.fields.join(", ")}
                    </span>
                  </div>

                  <MetadataDiffBlocks
                    beforeLabel="Previous"
                    afterLabel="Updated"
                    title={
                      entry.fields.includes("title")
                        ? { before: entry.before.title, after: entry.after.title }
                        : null
                    }
                    caption={
                      entry.fields.includes("caption")
                        ? { before: entry.before.caption, after: entry.after.caption }
                        : null
                    }
                    tags={
                      entry.fields.includes("tags")
                        ? { before: entry.before.tags, after: entry.after.tags }
                        : null
                    }
                  />

                  {entry.note && (
                    <p className="text-[11px] font-medium text-muted-foreground">{entry.note}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
