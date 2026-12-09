"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Film,
  FolderSync,
  HardDrive,
  Play,
  RefreshCw,
  Search,
  Send,
  Subtitles,
  Trash2,
  Upload,
} from "lucide-react";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import { isLongFormDuration } from "@/server/publishing/validation";
import type { ScannedHubzProject } from "@/features/hubz-importer/scanner";
import { formatBytes, formatDurationMs } from "@/lib/time";
import { buildPaginationItems } from "@/server/analytics/metrics";

export type LibraryVideoItem = {
  id: string;
  sourceProjectSlug: string | null;
  season?: string | null;
  originalName: string;
  storagePath: string;
  thumbnail9x16Path: string | null;
  thumbnail16x9Path: string | null;
  subtitlePath: string | null;
  sizeBytes: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  kit: ParsedHubzKit | null;
  jobCount: number;
  publishedPlatforms?: string[];
  createdAt: string;
};

const PLATFORM_CHIP_META: Record<string, { short: string; cls: string }> = {
  YOUTUBE: { short: "YT", cls: "brand-yt" },
  FACEBOOK: { short: "FB", cls: "brand-fb" },
  INSTAGRAM: { short: "IG", cls: "brand-ig" },
  TIKTOK: { short: "TT", cls: "brand-tt" },
};

type ScanResult = {
  rootPath: string;
  exists: boolean;
  projects: ScannedHubzProject[];
};

type ReelFilter = "ALL" | "UNSCHEDULED" | "SCHEDULED";
type FormatFilter = "ALL" | "SHORT" | "LONG";

const FORMAT_FILTER_LABELS: Record<FormatFilter, string> = {
  ALL: "All formats",
  SHORT: "Short-form (≤3m)",
  LONG: "Long-form (>3m)",
};

const REEL_FILTER_TABS: Array<{ id: ReelFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "UNSCHEDULED", label: "Not scheduled" },
  { id: "SCHEDULED", label: "Has jobs" },
];

const REEL_PAGE_SIZE_LABELS: Record<string, string> = {
  "12": "12 / page",
  "24": "24 / page",
  "48": "48 / page",
};

export function LibraryClient({
  initialVideos,
  initialScan,
}: {
  initialVideos: LibraryVideoItem[];
  initialScan: ScanResult;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [videos, setVideos] = useState<LibraryVideoItem[]>(initialVideos);
  const [scan, setScan] = useState<ScanResult>(initialScan);
  const [prevInitialVideos, setPrevInitialVideos] = useState(initialVideos);
  const [prevInitialScan, setPrevInitialScan] = useState(initialScan);
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>(
    initialScan.projects.filter((p) => !p.alreadyImported).map((p) => p.slug)
  );
  if (initialVideos !== prevInitialVideos) {
    setPrevInitialVideos(initialVideos);
    setVideos(initialVideos);
  }
  if (initialScan !== prevInitialScan) {
    setPrevInitialScan(initialScan);
    setScan(initialScan);
    setSelectedSlugs(
      initialScan.projects.filter((p) => !p.alreadyImported).map((p) => p.slug)
    );
  }
  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [refreshingSlug, setRefreshingSlug] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [previewVideo, setPreviewVideo] = useState<LibraryVideoItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LibraryVideoItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [importedPanelOpen, setImportedPanelOpen] = useState(false);
  const [importedSearch, setImportedSearch] = useState("");
  const [reelFilter, setReelFilter] = useState<ReelFilter>("ALL");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("ALL");
  const [seasonFilter, setSeasonFilter] = useState<string>("ALL");
  const [reelSearch, setReelSearch] = useState("");
  const [reelPageSize, setReelPageSize] = useState<number>(12);
  const [reelPage, setReelPage] = useState<number>(1);
  const [reclaiming, setReclaiming] = useState(false);

  function refreshAll() {
    window.dispatchEvent(new Event("hubz:notifications-refresh"));
    router.refresh();
  }

  async function handleRescan() {
    setScanning(true);
    try {
      const res = await fetch("/api/hubz-import");
      const sData = (await res.json().catch(() => null)) as ScanResult | null;
      if (!res.ok || !sData) {
        toast.error("Failed to rescan project folders.");
        return;
      }
      setScan(sData);
      const pending = sData.projects.filter((p) => !p.alreadyImported);
      setSelectedSlugs(pending.map((p) => p.slug));
      toast.info(
        pending.length > 0
          ? `Found ${pending.length} unimported ${pending.length === 1 ? "project" : "projects"}.`
          : `All ${sData.projects.length} projects are already imported.`
      );
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
    } catch {
      toast.error("Network error while rescanning folders.");
    } finally {
      setScanning(false);
    }
  }

  async function handleRefreshMetadata(slugs?: string[]) {
    const key = slugs && slugs.length === 1 ? slugs[0] : "__ALL__";
    setRefreshingSlug(key);
    try {
      const res = await fetch("/api/hubz-import", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(slugs ? { slugs } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        updated?: number;
        checked?: number;
        missing?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to sync project kits.");
        return;
      }
      if ((data.updated ?? 0) > 0) {
        toast.success(
          `Updated video & metadata for ${data.updated} project${data.updated === 1 ? "" : "s"}.`
        );
      } else {
        toast.info(
          slugs && slugs.length === 1
            ? `No video or metadata changes detected for ${slugs[0]}.`
            : "All imported project videos & metadata are already up to date."
        );
      }
      refreshAll();
    } catch {
      toast.error("Network error while syncing project kits.");
    } finally {
      setRefreshingSlug(null);
    }
  }

  async function handleReclaimDuplicates() {
    setReclaiming(true);
    try {
      const res = await fetch("/api/hubz-import", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reclaim-duplicates" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        converted?: number;
        bytesFreed?: number;
        skipped?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to reclaim duplicate MP4 files.");
        return;
      }
      if ((data.converted ?? 0) > 0) {
        toast.success(
          `Switched ${data.converted} project${data.converted === 1 ? "" : "s"} to zero-copy (freed ${formatBytes(data.bytesFreed ?? 0)}).`
        );
      } else {
        toast.info("No duplicate MP4 copies found to reclaim.");
      }
      refreshAll();
    } catch {
      toast.error("Network error while reclaiming duplicate MP4 files.");
    } finally {
      setReclaiming(false);
    }
  }

  async function handleBatchImport() {
    if (selectedSlugs.length === 0) return;
    setImporting(true);
    try {
      const res = await fetch("/api/hubz-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slugs: selectedSlugs }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: Array<{ status: string }>;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to import selected projects.");
        return;
      }
      const importedCount = (data.results ?? []).filter((r) => r.status === "imported").length;
      toast.success(
        `Imported ${importedCount} project${importedCount === 1 ? "" : "s"} with full metadata.`
      );
      refreshAll();
    } catch {
      toast.error("Network error while importing projects.");
    } finally {
      setImporting(false);
    }
  }

  async function handleManualUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/videos", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Upload failed.");
        return;
      }
      toast.success(`Uploaded ${file.name} to library.`);
      refreshAll();
    } catch {
      toast.error("Network error while uploading file.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/videos/${deleteTarget.id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to delete video.");
        return;
      }
      setSelectedVideoIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      toast.success(
        `Removed ${deleteTarget.sourceProjectSlug ?? deleteTarget.originalName} from library.`
      );
      setDeleteTarget(null);
      refreshAll();
    } catch {
      toast.error("Network error while deleting video.");
    } finally {
      setDeleting(false);
    }
  }

  function toggleSlug(slug: string) {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  }

  function toggleVideoSelection(id: string) {
    setSelectedVideoIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  const pendingProjects = useMemo(
    () => scan.projects.filter((p) => !p.alreadyImported),
    [scan.projects]
  );
  const importedProjects = useMemo(
    () => scan.projects.filter((p) => p.alreadyImported),
    [scan.projects]
  );
  const filteredImportedProjects = useMemo(() => {
    const q = importedSearch.trim().toLowerCase();
    if (!q) return importedProjects;
    return importedProjects.filter(
      (p) =>
        p.slug.toLowerCase().includes(q) ||
        (p.kit?.titleVariants[0] ?? "").toLowerCase().includes(q) ||
        (p.kit?.projectTitle ?? "").toLowerCase().includes(q)
    );
  }, [importedProjects, importedSearch]);

  const legacyDuplicateStats = useMemo(() => {
    let count = 0;
    let bytes = 0;
    for (const v of videos) {
      if (v.sourceProjectSlug && v.storagePath.startsWith("videos/")) {
        count += 1;
        bytes += v.sizeBytes;
      }
    }
    return { count, bytes };
  }, [videos]);

  const availableSeasons = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      if (v.season) set.add(v.season);
    }
    for (const p of scan.projects) {
      if (p.season) set.add(p.season);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [videos, scan.projects]);

  const seasonFilterLabels = useMemo(() => {
    const labels: Record<string, string> = { ALL: "All seasons" };
    for (const s of availableSeasons) labels[s] = s;
    return labels;
  }, [availableSeasons]);

  const filteredVideos = useMemo(() => {
    const q = reelSearch.trim().toLowerCase();
    return videos.filter((v) => {
      if (reelFilter === "UNSCHEDULED" && v.jobCount > 0) return false;
      if (reelFilter === "SCHEDULED" && v.jobCount === 0) return false;
      if (formatFilter === "SHORT" && isLongFormDuration(v.durationMs)) return false;
      if (formatFilter === "LONG" && !isLongFormDuration(v.durationMs)) return false;
      if (seasonFilter !== "ALL" && v.season !== seasonFilter) return false;
      if (!q) return true;
      return (
        (v.sourceProjectSlug ?? "").toLowerCase().includes(q) ||
        (v.season ?? "").toLowerCase().includes(q) ||
        v.originalName.toLowerCase().includes(q) ||
        (v.kit?.titleVariants[0] ?? "").toLowerCase().includes(q) ||
        (v.kit?.projectTitle ?? "").toLowerCase().includes(q)
      );
    });
  }, [videos, reelFilter, formatFilter, seasonFilter, reelSearch]);

  const totalReelPages = Math.max(1, Math.ceil(filteredVideos.length / reelPageSize));
  const safeReelPage = Math.min(reelPage, totalReelPages);
  const reelPageStart = (safeReelPage - 1) * reelPageSize;
  const pagedVideos = useMemo(
    () => filteredVideos.slice(reelPageStart, reelPageStart + reelPageSize),
    [filteredVideos, reelPageStart, reelPageSize]
  );
  const allVisibleSelected =
    pagedVideos.length > 0 && pagedVideos.every((v) => selectedVideoIds.includes(v.id));

  function renderProjectRow(proj: ScannedHubzProject) {
    const checked = selectedSlugs.includes(proj.slug);
    return (
      <div
        key={proj.slug}
        className="row-interactive flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <Checkbox
            checked={proj.alreadyImported || checked}
            disabled={proj.alreadyImported}
            onCheckedChange={() => toggleSlug(proj.slug)}
            aria-label={`Select project ${proj.slug}`}
            className="mt-0.5"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-foreground">
                {proj.slug}
              </span>
              <span className="tabular-num text-xs text-muted-foreground">
                {formatBytes(proj.videoSizeBytes)}
              </span>
            </div>
            <p className="truncate text-xs text-muted-foreground max-w-[60ch]">
              {proj.kit?.titleVariants[0] ||
                proj.kit?.projectTitle ||
                proj.videoFileName}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {proj.hasSubtitle && (
            <span className="pill-neutral rounded-base px-2 py-0.5 text-xs font-bold">
              SRT
            </span>
          )}
          {proj.hasThumb9x16 && (
            <span className="pill-neutral rounded-base px-2 py-0.5 text-xs font-bold">
              9:16
            </span>
          )}
          {proj.hasThumb16x9 && (
            <span className="pill-neutral rounded-base px-2 py-0.5 text-xs font-bold">
              16:9
            </span>
          )}
          {proj.kit && (
            <span className="pill-neutral tabular-num rounded-base px-2 py-0.5 text-xs font-bold">
              {proj.kit.titleVariants.length} titles
            </span>
          )}
          {proj.kit?.tiktokCaption && (
            <span className="brand-tt rounded-base px-2 py-0.5 text-xs font-bold">
              TikTok
            </span>
          )}
          {proj.kit?.attributionText && (
            <span className="pill-warning rounded-base px-2 py-0.5 text-xs font-bold">
              CC BY 3.0
            </span>
          )}
          {proj.alreadyImported ? (
            <div className="inline-flex items-center gap-1.5">
              <span className="pill-success inline-flex items-center gap-1 rounded-base px-2.5 py-0.5 text-xs font-bold">
                <Check className="size-3" aria-hidden="true" />
                Imported
              </span>
              <Button
                type="button"
                variant="neutral"
                size="xs"
                disabled={refreshingSlug !== null}
                onClick={() => handleRefreshMetadata([proj.slug])}
                title="Refresh MP4 video, metadata.md, thumbnails, and .srt from local folder"
                className="cursor-pointer font-bold"
              >
                <RefreshCw
                  className={`size-3 ${refreshingSlug === proj.slug ? "motion-safe:animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            </div>
          ) : (
            <span className="pill-info rounded-base px-2.5 py-0.5 text-xs font-bold">
              Ready
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Video library
          </h1>
          <p className="text-sm text-muted-foreground">
            Batch-import generated video kits from your local folders or upload standalone MP4 files.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="neutral"
            size="sm"
            onClick={handleRescan}
            disabled={scanning}
            className="cursor-pointer"
          >
            <FolderSync className="size-4" aria-hidden="true" />
            <span>{scanning ? "Scanning…" : "Rescan folders"}</span>
          </Button>

          <Button
            type="button"
            variant="neutral"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="cursor-pointer"
          >
            <Upload className="size-4" aria-hidden="true" />
            <span>{uploading ? "Uploading…" : "Upload MP4"}</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,.webm"
            className="sr-only"
            tabIndex={-1}
            aria-label="Upload MP4 file"
            onChange={handleManualUpload}
            disabled={uploading}
          />
        </div>
      </div>

      {/* Hubz Auto-Importer Card */}
      <section aria-label="Hubz Project Kit Auto-Importer" className="neo-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-border bg-main px-5 py-4 text-main-foreground">
          <div className="space-y-0.5">
            <h2 className="text-lg font-bold text-main-foreground">
              Hubz project kit sync
            </h2>
            <p className="text-xs font-medium text-main-foreground/85">
              {scan.exists
                ? `${scan.projects.length} projects detected (${pendingProjects.length} new). Imports MP4, SRT, covers, title variants, captions, and tags in one click.`
                : `Project directory not found at ${scan.rootPath}.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {legacyDuplicateStats.count > 0 && (
              <Button
                type="button"
                variant="neutral"
                size="sm"
                onClick={handleReclaimDuplicates}
                disabled={reclaiming || refreshingSlug !== null}
                title="Switch legacy imported MP4 copies in media/videos/ to zero-copy references and free disk space"
                className="cursor-pointer font-bold"
              >
                <HardDrive className="size-3.5" aria-hidden="true" />
                <span>
                  {reclaiming
                    ? "Freeing disk…"
                    : `Free duplicate MP4s (${formatBytes(legacyDuplicateStats.bytes)})`}
                </span>
              </Button>
            )}
            {scan.projects.some((p) => p.alreadyImported) && (
              <Button
                type="button"
                variant="neutral"
                size="sm"
                onClick={() => handleRefreshMetadata()}
                disabled={refreshingSlug !== null}
                title="Refresh changed MP4 videos, metadata.md, thumbnails, and .srt for all imported projects"
                className="cursor-pointer font-bold"
              >
                <RefreshCw
                  className={`size-3.5 ${refreshingSlug === "__ALL__" ? "motion-safe:animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>
                  {refreshingSlug === "__ALL__" ? "Syncing kits…" : "Sync all kits"}
                </span>
              </Button>
            )}
            {pendingProjects.length > 0 && (
              <Button
                variant="neutral"
                size="sm"
                onClick={handleBatchImport}
                disabled={importing || selectedSlugs.length === 0}
                className="cursor-pointer font-bold"
              >
                {importing
                  ? "Importing…"
                  : `Import selected (${selectedSlugs.length})`}
              </Button>
            )}
          </div>
        </div>

        {scan.projects.length > 0 && (
          <div className="divide-y-2 divide-border">
            {pendingProjects.length > 0 ? (
              <div className="max-h-96 overflow-y-auto divide-y-2 divide-border">
                {pendingProjects.map((proj) => renderProjectRow(proj))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-background px-5 py-3 text-xs">
                <span className="inline-flex items-center gap-2 font-bold text-foreground">
                  <Check className="size-4 shrink-0" aria-hidden="true" />
                  <span className="tabular-num">
                    All {importedProjects.length} local{" "}
                    {importedProjects.length === 1 ? "project is" : "projects are"} synced to
                    Library.
                  </span>
                </span>
                <span className="text-muted-foreground">
                  Render a new video or click Sync all kits after re-rendering MP4 or editing metadata.md.
                </span>
              </div>
            )}

            {importedProjects.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setImportedPanelOpen((prev) => !prev)}
                  aria-expanded={importedPanelOpen}
                  className="row-interactive flex w-full cursor-pointer items-center justify-between gap-3 bg-secondary-background px-5 py-3 text-xs font-bold text-foreground"
                >
                  <span className="inline-flex items-center gap-2">
                    {importedPanelOpen ? (
                      <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span className="tabular-num">
                      Imported projects ({importedProjects.length})
                    </span>
                  </span>
                  <span className="text-muted-foreground font-medium">
                    {importedPanelOpen ? "Hide list" : "Expand to refresh individual kits"}
                  </span>
                </button>

                {importedPanelOpen && (
                  <div className="border-t-2 border-border">
                    {importedProjects.length > 5 && (
                      <div className="border-b-2 border-border bg-background px-5 py-2.5">
                        <div className="relative max-w-xs">
                          <Search
                            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <Input
                            type="search"
                            value={importedSearch}
                            onChange={(e) => setImportedSearch(e.target.value)}
                            placeholder="Filter imported projects…"
                            aria-label="Filter imported projects"
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                      </div>
                    )}
                    <div className="max-h-80 overflow-y-auto divide-y-2 divide-border">
                      {filteredImportedProjects.length === 0 ? (
                        <p className="px-5 py-6 text-center text-xs text-muted-foreground">
                          No imported projects match &ldquo;{importedSearch.trim()}&rdquo;.
                        </p>
                      ) : (
                        filteredImportedProjects.map((proj) => renderProjectRow(proj))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Vertical Reel Contact Sheet */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Saved reels ({filteredVideos.length}
              {filteredVideos.length !== videos.length ? ` of ${videos.length}` : ""})
            </h2>
          </div>

          {videos.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="tablist"
                aria-label="Filter saved reels"
                className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-secondary-background p-0.5 gap-0.5 shadow-shadow"
              >
                {REEL_FILTER_TABS.map((tab) => {
                  const active = reelFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setReelFilter(tab.id);
                        setReelPage(1);
                      }}
                      className={
                        active
                          ? "h-7 rounded-base border-2 border-border bg-main px-2.5 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                          : "h-7 rounded-base border-2 border-transparent px-2.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                      }
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <Select
                items={FORMAT_FILTER_LABELS}
                value={formatFilter}
                onValueChange={(val) => {
                  if (!val) return;
                  setFormatFilter(val as FormatFilter);
                  setReelPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Filter by video format"
                  className="h-9 w-[150px] bg-secondary-background text-foreground text-xs font-bold"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All formats</SelectItem>
                  <SelectItem value="SHORT">Short-form (≤3m)</SelectItem>
                  <SelectItem value="LONG">Long-form (&gt;3m)</SelectItem>
                </SelectContent>
              </Select>

              {availableSeasons.length > 0 && (
                <Select
                  items={seasonFilterLabels}
                  value={seasonFilter}
                  onValueChange={(val) => {
                    if (!val) return;
                    setSeasonFilter(val);
                    setReelPage(1);
                  }}
                >
                  <SelectTrigger
                    aria-label="Filter by season"
                    className="h-9 w-[136px] bg-secondary-background text-foreground text-xs font-bold"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All seasons</SelectItem>
                    {availableSeasons.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <div className="relative w-52 max-w-full">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={reelSearch}
                  onChange={(e) => {
                    setReelSearch(e.target.value);
                    setReelPage(1);
                  }}
                  placeholder="Search reels…"
                  aria-label="Search saved reels"
                  className="h-9 pl-8 text-xs"
                />
              </div>

              <Select
                items={REEL_PAGE_SIZE_LABELS}
                value={String(reelPageSize)}
                onValueChange={(val) => {
                  if (!val) return;
                  setReelPageSize(Number(val));
                  setReelPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Reels per page"
                  className="h-9 w-[112px] bg-secondary-background text-foreground text-xs font-bold"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="12">12 / page</SelectItem>
                  <SelectItem value="24">24 / page</SelectItem>
                  <SelectItem value="48">48 / page</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="neutral"
                size="xs"
                onClick={() => {
                  if (allVisibleSelected) {
                    const pageIds = new Set(pagedVideos.map((v) => v.id));
                    setSelectedVideoIds((prev) => prev.filter((id) => !pageIds.has(id)));
                  } else {
                    setSelectedVideoIds((prev) =>
                      Array.from(new Set([...prev, ...pagedVideos.map((v) => v.id)]))
                    );
                  }
                }}
                className="cursor-pointer font-bold"
              >
                {allVisibleSelected ? "Unselect page" : "Select page"}
              </Button>
            </div>
          )}
        </div>

        {filteredVideos.length === 0 ? (
          <div className="neo-card p-12 text-center space-y-2">
            <p className="text-base font-bold text-foreground">
              {videos.length === 0 ? "Your library is empty" : "No reels match this filter"}
            </p>
            <p className="text-xs text-muted-foreground">
              {videos.length === 0 ? (
                <>
                  Click <strong>Import selected</strong> above to bring in your generated video
                  kits.
                </>
              ) : (
                "Clear your search or switch the filter back to All."
              )}
            </p>
          </div>
        ) : (
          <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {pagedVideos.map((video) => {
              const selected = selectedVideoIds.includes(video.id);
              const durationSec = video.durationMs ? video.durationMs / 1000 : 0;
              const isLongForm = isLongFormDuration(video.durationMs);
              const isLandscape =
                video.width != null && video.height != null && video.width > video.height;
              const over90s = durationSec > 90;
              const durationRatio = Math.min(100, Math.round((durationSec / 90) * 100));
              const thumb = isLandscape
                ? video.thumbnail16x9Path || video.thumbnail9x16Path
                : video.thumbnail9x16Path || video.thumbnail16x9Path;

              return (
                <article
                  key={video.id}
                  className={
                    selected
                      ? "neo-card overflow-hidden flex flex-col ring-4 ring-main"
                      : "neo-card overflow-hidden flex flex-col"
                  }
                >
                  {/* Poster Frame: keep 16:9 text readable via contain, crop portrait via cover */}
                  <div className="media-frame aspect-[4/5] w-full border-b-2 border-border bg-background">
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/media/stream/${thumb}`}
                        alt=""
                        loading="lazy"
                        className={
                          isLandscape
                            ? "h-full w-full object-contain"
                            : "h-full w-full object-cover"
                        }
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center">
                        <Film className="size-8 text-muted-foreground" aria-hidden="true" />
                      </div>
                    )}

                    <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-base border-2 border-border bg-secondary-background px-2.5 py-1.5 shadow-shadow">
                      <Checkbox
                        checked={selected}
                        onCheckedChange={() => toggleVideoSelection(video.id)}
                        aria-label={`Select ${video.sourceProjectSlug ?? video.originalName}`}
                      />
                      <span className="tabular-num text-xs font-bold text-foreground">
                        {formatDurationMs(video.durationMs)}
                      </span>
                    </div>

                    <Button
                      type="button"
                      variant="default"
                      size="icon-sm"
                      onClick={() => setPreviewVideo(video)}
                      aria-label={`Play preview ${video.originalName}`}
                      className="absolute right-3 bottom-3 cursor-pointer"
                    >
                      <Play className="size-4" aria-hidden="true" />
                    </Button>
                  </div>

                  {/* Metadata Body */}
                  <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <h3 className="line-clamp-2 text-sm font-bold text-foreground leading-snug">
                          {video.kit?.titleVariants[0] ||
                            video.kit?.projectTitle ||
                            video.originalName}
                        </h3>
                        {video.sourceProjectSlug && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {video.season && (
                              <span className="pill-neutral shrink-0 rounded-base px-1.5 py-0.5 font-mono text-[10px] font-bold">
                                {video.season}
                              </span>
                            )}
                            <p className="font-mono text-xs text-muted-foreground truncate">
                              {video.sourceProjectSlug}
                            </p>
                          </div>
                        )}
                      </div>

                      {isLongForm ? (
                        <div className="flex items-center justify-between rounded-base border-2 border-border bg-background px-2.5 py-1.5 text-xs">
                          <span className="font-bold text-foreground">Long-form video</span>
                          <span className="tabular-num font-mono font-bold text-muted-foreground">
                            YT + FB Video
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-muted-foreground">
                            <span className="font-medium">Reels limit (90s)</span>
                            <span className="tabular-num font-bold text-foreground">
                              {durationSec.toFixed(1)}s
                            </span>
                          </div>
                          <div className="meter-track">
                            <span
                              className={over90s ? "meter-fill-warning" : "meter-fill-primary"}
                              style={{ width: `${durationRatio}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <dl className="grid grid-cols-3 gap-2 border-t-2 border-border pt-2.5 text-xs">
                        <div className="min-w-0">
                          <dt className="text-muted-foreground">Size</dt>
                          <dd className="tabular-num truncate font-bold text-foreground">
                            {formatBytes(video.sizeBytes)}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-muted-foreground">Frame</dt>
                          <dd className="tabular-num truncate font-bold text-foreground">
                            {video.width && video.height ? `${video.width}×${video.height}` : "-"}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-muted-foreground">Jobs</dt>
                          <dd className="tabular-num truncate font-bold text-foreground">
                            {video.jobCount > 0 ? (
                              <Link
                                href={
                                  (video.publishedPlatforms?.length ?? 0) > 0
                                    ? `/analytics/${video.id}`
                                    : "/queue"
                                }
                                className="underline decoration-2 underline-offset-4 hover:opacity-75"
                              >
                                {video.jobCount}
                              </Link>
                            ) : (
                              0
                            )}
                          </dd>
                        </div>
                      </dl>

                      {(video.subtitlePath ||
                        video.kit?.tiktokCaption ||
                        over90s ||
                        (video.publishedPlatforms?.length ?? 0) > 0) && (
                        <div className="space-y-2">
                          {(video.subtitlePath || video.kit?.tiktokCaption) && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              {video.subtitlePath && (
                                <span
                                  title="Includes .srt caption file for YouTube"
                                  className="inline-flex items-center gap-1 font-medium"
                                >
                                  <Subtitles className="size-3.5 text-foreground" aria-hidden="true" />
                                  <span>Captions</span>
                                </span>
                              )}
                              {video.kit?.tiktokCaption && (
                                <span
                                  title="Includes dedicated TikTok caption & hashtags"
                                  className="font-medium text-foreground"
                                >
                                  TikTok copy ready
                                </span>
                              )}
                            </div>
                          )}

                          {((over90s && !isLongForm) ||
                            (video.publishedPlatforms?.length ?? 0) > 0) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {over90s && !isLongForm && (
                                <span className="pill-warning inline-flex items-center gap-1 rounded-base px-2 py-0.5 text-[11px] font-bold">
                                  <AlertTriangle className="size-3" aria-hidden="true" />
                                  Over 90s (Page Video)
                                </span>
                              )}
                              {(video.publishedPlatforms ?? []).map((p) => {
                                const chip = PLATFORM_CHIP_META[p];
                                if (!chip) return null;
                                return (
                                  <Link
                                    key={p}
                                    href={`/analytics/${video.id}`}
                                    title={`View ${p} analytics & details`}
                                    className={`${chip.cls} rounded-base px-1.5 py-0.5 text-[11px] font-bold hover:opacity-85`}
                                  >
                                    {chip.short}
                                  </Link>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-border pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          variant="default"
                          size="xs"
                          nativeButton={false}
                          render={<Link href={`/compose?videos=${video.id}`} />}
                        >
                          Schedule
                        </Button>
                        {video.jobCount > 0 && (
                          <Button
                            variant="neutral"
                            size="xs"
                            nativeButton={false}
                            render={
                              <Link
                                href={
                                  (video.publishedPlatforms?.length ?? 0) > 0
                                    ? `/analytics/${video.id}`
                                    : "/queue"
                                }
                              />
                            }
                            className="font-bold"
                          >
                            {(video.publishedPlatforms?.length ?? 0) > 0 ? "Analytics" : "Queue"}
                          </Button>
                        )}
                        {(video.publishedPlatforms?.length ?? 0) > 0 && (
                          <Button
                            variant="neutral"
                            size="xs"
                            nativeButton={false}
                            render={
                              <Link
                                href={`/history?q=${encodeURIComponent(
                                  video.sourceProjectSlug || video.originalName
                                )}`}
                              />
                            }
                            className="font-bold"
                          >
                            History
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {video.sourceProjectSlug && (
                          <Button
                            type="button"
                            variant="neutral"
                            size="icon-xs"
                            disabled={refreshingSlug !== null}
                            onClick={() => handleRefreshMetadata([video.sourceProjectSlug!])}
                            aria-label={`Refresh metadata for ${video.sourceProjectSlug}`}
                            title="Refresh MP4 video, metadata.md, thumbnails, and .srt from local folder"
                            className="cursor-pointer"
                          >
                            <RefreshCw
                              className={`size-3.5 ${refreshingSlug === video.sourceProjectSlug ? "motion-safe:animate-spin" : ""}`}
                              aria-hidden="true"
                            />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="neutral"
                          size="icon-xs"
                          onClick={() => setDeleteTarget(video)}
                          aria-label={`Delete ${video.originalName}`}
                          className="cursor-pointer"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {filteredVideos.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="tabular-num text-muted-foreground">
              Showing{" "}
              <strong className="font-mono text-foreground">
                {reelPageStart + 1}-{Math.min(reelPageStart + reelPageSize, filteredVideos.length)}
              </strong>{" "}
              of{" "}
              <strong className="font-mono text-foreground">{filteredVideos.length}</strong> videos
            </span>

            <nav aria-label="Saved reels pagination" className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="neutral"
                disabled={safeReelPage <= 1}
                onClick={() => setReelPage((p) => Math.max(1, p - 1))}
                className="cursor-pointer font-bold"
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
                <span>Previous</span>
              </Button>

              {buildPaginationItems(safeReelPage, totalReelPages).map((item, idx) =>
                item === "ellipsis" ? (
                  <span
                    key={`reel-ellipsis-${idx}`}
                    aria-hidden="true"
                    className="px-1.5 font-mono font-bold text-muted-foreground select-none"
                  >
                    …
                  </span>
                ) : (
                  <Button
                    key={item}
                    type="button"
                    size="xs"
                    variant={item === safeReelPage ? "default" : "neutral"}
                    aria-current={item === safeReelPage ? "page" : undefined}
                    onClick={() => setReelPage(item)}
                    className="tabular-num min-w-7 cursor-pointer font-mono font-bold"
                  >
                    {item}
                  </Button>
                )
              )}

              <Button
                type="button"
                size="xs"
                variant="neutral"
                disabled={safeReelPage >= totalReelPages}
                onClick={() => setReelPage((p) => Math.min(totalReelPages, p + 1))}
                className="cursor-pointer font-bold"
              >
                <span>Next</span>
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Button>
            </nav>
          </div>
        )}
      </section>

      {/* Sticky Bottom Batch Bar */}
      {selectedVideoIds.length > 0 && (
        <div className="fixed right-4 bottom-4 sm:right-6 sm:bottom-6 z-40 max-w-[calc(100vw-2rem)] neo-card bg-main text-main-foreground px-3.5 py-2.5 flex flex-wrap items-center gap-3">
          <div className="text-xs font-bold">
            <span className="tabular-num">
              {selectedVideoIds.length} video{selectedVideoIds.length === 1 ? "" : "s"}
            </span>
            <span className="ml-1.5">selected</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="neutral"
              size="sm"
              onClick={() => setSelectedVideoIds([])}
              className="cursor-pointer font-bold"
            >
              Clear
            </Button>
            <Button
              variant="neutral"
              size="sm"
              nativeButton={false}
              render={<Link href={`/compose?videos=${selectedVideoIds.join(",")}`} />}
            >
              <Send className="size-3.5" aria-hidden="true" />
              <span>Batch compose</span>
            </Button>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      <Dialog open={Boolean(previewVideo)} onOpenChange={(o) => !o && setPreviewVideo(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              {previewVideo?.kit?.titleVariants[0] ?? previewVideo?.originalName}
            </DialogTitle>
          </DialogHeader>
          {previewVideo && (
            <div className="space-y-4">
              <div className="rounded-base border-2 border-border bg-secondary-background overflow-hidden flex justify-center">
                <video
                  controls
                  poster={(() => {
                    const isLand =
                      previewVideo.width != null &&
                      previewVideo.height != null &&
                      previewVideo.width > previewVideo.height;
                    const poster = isLand
                      ? previewVideo.thumbnail16x9Path || previewVideo.thumbnail9x16Path
                      : previewVideo.thumbnail9x16Path || previewVideo.thumbnail16x9Path;
                    return poster ? `/api/media/stream/${poster}` : undefined;
                  })()}
                  className="max-h-[64vh] w-auto"
                  src={`/api/media/stream/${previewVideo.storagePath}`}
                />
              </div>
              <dl className="grid grid-cols-3 gap-3 border-t-2 border-border pt-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">Duration</dt>
                  <dd className="tabular-num font-bold text-foreground">
                    {formatDurationMs(previewVideo.durationMs)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Resolution</dt>
                  <dd className="tabular-num font-bold text-foreground">
                    {previewVideo.width && previewVideo.height
                      ? `${previewVideo.width}×${previewVideo.height}`
                      : "-"}{" "}
                    ({previewVideo.fps ?? "-"} fps)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">File size</dt>
                  <dd className="tabular-num font-bold text-foreground">
                    {formatBytes(previewVideo.sizeBytes)}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete video from library?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the imported copy of{" "}
              <strong>{deleteTarget?.sourceProjectSlug ?? deleteTarget?.originalName}</strong> and
              its scheduled jobs from Local Social Publisher. Your original files in{" "}
              <code className="font-mono text-xs">hubz-video</code> stay untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Keep video</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="cursor-pointer bg-destructive text-destructive-foreground"
            >
              {deleting ? "Deleting…" : "Delete copy"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
