"use client";

import { memo, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  Film,
  GitCompareArrows,
  Search,
  Send,
  X,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { PlatformBadge } from "@/components/platform-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { formatDurationMs } from "@/lib/time";
import {
  aggregateAnalyticsDashboard,
  ANALYTICS_PLATFORMS,
  type AnalyticsJobInput,
  type AnalyticsPlatform,
  buildVideoComparisonDataset,
  type CompareMetricKey,
  formatCompactNumber,
  sliceAnalyticsJobsForDateRange,
  toJakartaDateKey,
  type VideoComparisonPoint,
  type VideoLeaderboardRow,
} from "@/server/analytics/metrics";

type PlatformFilter = "ALL" | AnalyticsPlatform;
type DateRangeFilter = "7d" | "30d" | "ALL";

const PLATFORM_TABS: Array<{ id: PlatformFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "YOUTUBE", label: "YouTube" },
  { id: "FACEBOOK", label: "Facebook" },
  { id: "INSTAGRAM", label: "Instagram" },
  { id: "TIKTOK", label: "TikTok" },
];

const RANGE_TABS: Array<{ id: DateRangeFilter; label: string }> = [
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "ALL", label: "All" },
];

const COMPARE_METRIC_TABS: Array<{ id: CompareMetricKey; label: string }> = [
  { id: "views", label: "Views" },
  { id: "likes", label: "Likes" },
  { id: "comments", label: "Comments" },
  { id: "engagementRate", label: "Eng. %" },
];

const PLATFORM_LABELS: Record<AnalyticsPlatform, string> = {
  YOUTUBE: "YouTube",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  TIKTOK: "TikTok",
};

const comparisonChartConfig = {
  YOUTUBE: { label: "YouTube", color: "var(--brand-yt-bg)" },
  FACEBOOK: { label: "Facebook", color: "var(--brand-fb-bg)" },
  INSTAGRAM: { label: "Instagram", color: "var(--brand-ig-bg)" },
  TIKTOK: { label: "TikTok", color: "var(--brand-tt-bg)" },
} satisfies ChartConfig;

function formatCompareValue(value: number, metric: CompareMetricKey): string {
  if (metric === "engagementRate") return `${value.toFixed(1)}%`;
  return formatCompactNumber(value);
}

function getRowCompareMetricValue(row: VideoLeaderboardRow, metric: CompareMetricKey): number {
  if (metric === "likes") return row.totalLikes;
  if (metric === "comments") return row.totalComments;
  if (metric === "engagementRate") return row.engagementRate;
  return row.totalViews;
}
function getCutoffDateKey(range: DateRangeFilter): string | null {
  if (range === "ALL") return null;
  const days = range === "7d" ? 7 : 30;
  const cutoff = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
  return toJakartaDateKey(cutoff);
}

const CompareBarChartCard = memo(function CompareBarChartCard({
  comparisonDataset,
  platformFilter,
  compareMetric,
  dateRange,
  visiblePlatforms,
}: {
  comparisonDataset: VideoComparisonPoint[];
  platformFilter: PlatformFilter;
  compareMetric: CompareMetricKey;
  dateRange: DateRangeFilter;
  visiblePlatforms: readonly AnalyticsPlatform[];
}) {
  const rangeLabel =
    dateRange === "7d" ? "last 7d growth" : dateRange === "30d" ? "last 30d growth" : "all-time";
  return (
    <div className="neo-card neo-enter neo-delay-1 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-foreground">
            {platformFilter === "ALL"
              ? `All platforms breakdown (${comparisonDataset.length} videos)`
              : `${PLATFORM_LABELS[platformFilter]} comparison (${comparisonDataset.length} videos)`}
          </h2>
          <p className="text-xs text-muted-foreground">
            Comparing {COMPARE_METRIC_TABS.find((t) => t.id === compareMetric)?.label} ({rangeLabel})
            {platformFilter === "ALL"
              ? " across YouTube, Facebook, Instagram, and TikTok"
              : ` on ${PLATFORM_LABELS[platformFilter]} only`}
          </p>
        </div>
        {platformFilter !== "ALL" && <PlatformBadge platform={platformFilter} />}
      </div>

      <ChartContainer config={comparisonChartConfig} className="h-[300px] w-full aspect-auto">
        <BarChart
          accessibilityLayer
          data={comparisonDataset}
          margin={{ top: 24, right: 12, left: 0, bottom: 0 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="shortTitle"
            interval="preserveStartEnd"
            tickLine={false}
            tickMargin={10}
            axisLine={false}
            tick={{ fill: "var(--foreground)", fontSize: 11, fontWeight: 700 }}
            tickFormatter={(v: string) =>
              v.length > 11 ? `${v.slice(0, 10).trimEnd()}…` : v
            }
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={48}
            allowDecimals={compareMetric === "engagementRate"}
            tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
            tickFormatter={(v) => formatCompareValue(Number(v ?? 0), compareMetric)}
          />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", fillOpacity: 0.35 }}
            content={<ChartTooltipContent indicator="dot" />}
          />
          {platformFilter === "ALL" && <ChartLegend content={<ChartLegendContent />} />}
          {visiblePlatforms.map((platform) => (
            <Bar
              key={platform}
              dataKey={platform}
              fill={`var(--color-${platform})`}
              stroke="var(--border)"
              strokeWidth={2}
              radius={[5, 5, 0, 0]}
              maxBarSize={platformFilter === "ALL" ? 36 : 64}
              isAnimationActive={true}
              animationDuration={280}
              animationEasing="ease-out"
            >
              {platformFilter !== "ALL" && (
                <LabelList
                  dataKey={platform}
                  position="top"
                  offset={8}
                  fontSize={12}
                  fontWeight={700}
                  fill="var(--foreground)"
                  className="tabular-num fill-foreground font-mono font-bold"
                  formatter={(v: unknown) =>
                    formatCompareValue(Number(v ?? 0), compareMetric)
                  }
                />
              )}
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
});

export function VideoCompareClient({
  initialJobs,
  initialSelectedIds,
}: {
  initialJobs: AnalyticsJobInput[];
  initialSelectedIds: string[];
}) {
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("ALL");
  const [dateRange, setDateRange] = useState<DateRangeFilter>("30d");
  const [compareMetric, setCompareMetric] = useState<CompareMetricKey>("views");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredJobs = useMemo(() => {
    const cutoffKey = getCutoffDateKey(dateRange);
    const byPlatform = initialJobs.filter(
      (job) => platformFilter === "ALL" || job.platform === platformFilter
    );
    return sliceAnalyticsJobsForDateRange(byPlatform, cutoffKey);
  }, [initialJobs, platformFilter, dateRange]);

  const windowDays = dateRange === "7d" ? 7 : dateRange === "30d" ? 30 : null;

  const summary = useMemo(
    () => aggregateAnalyticsDashboard(filteredJobs, undefined, { windowDays }),
    [filteredJobs, windowDays]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const initialSliced = sliceAnalyticsJobsForDateRange(initialJobs, getCutoffDateKey("30d"));
    const initialSummary = aggregateAnalyticsDashboard(initialSliced, undefined, { windowDays: 30 });
    const validPre = initialSelectedIds.filter((id) =>
      initialSummary.videoLeaderboard.some((row) => row.videoId === id)
    );
    if (validPre.length > 0) return validPre.slice(0, 4);
    return initialSummary.videoLeaderboard
      .slice(0, Math.min(4, initialSummary.videoLeaderboard.length))
      .map((r) => r.videoId);
  });

  const activeSelectedIds = useMemo(() => {
    const available = new Set(summary.videoLeaderboard.map((r) => r.videoId));
    return selectedIds.filter((id) => available.has(id)).slice(0, 4);
  }, [selectedIds, summary.videoLeaderboard]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (activeSelectedIds.length > 0) {
      params.set("videos", activeSelectedIds.join(","));
    } else {
      params.delete("videos");
    }
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [activeSelectedIds]);

  async function handleCopyCompareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Comparison link copied to clipboard.");
    } catch {
      toast.error("Could not copy comparison link.");
    }
  }

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return summary.videoLeaderboard;
    return summary.videoLeaderboard.filter(
      (row) =>
        row.videoTitle.toLowerCase().includes(q) || row.videoLabel.toLowerCase().includes(q)
    );
  }, [summary.videoLeaderboard, searchQuery]);

  const rowById = useMemo(
    () => new Map(summary.videoLeaderboard.map((r) => [r.videoId, r])),
    [summary.videoLeaderboard]
  );

  const comparisonDataset = useMemo(
    () =>
      buildVideoComparisonDataset(summary.videoLeaderboard, activeSelectedIds, compareMetric, 4),
    [summary.videoLeaderboard, activeSelectedIds, compareMetric]
  );

  const visiblePlatforms: readonly AnalyticsPlatform[] = useMemo(
    () => (platformFilter === "ALL" ? ANALYTICS_PLATFORMS : [platformFilter]),
    [platformFilter]
  );

  function toggleVideo(videoId: string) {
    const available = new Set(summary.videoLeaderboard.map((r) => r.videoId));
    setSelectedIds((prev) => {
      const pruned = prev.filter((id) => available.has(id));
      if (pruned.includes(videoId)) {
        return pruned.filter((id) => id !== videoId);
      }
      if (pruned.length >= 4) {
        toast.info("Select up to 4 videos at a time to compare.");
        return pruned;
      }
      return [...pruned, videoId];
    });
  }

  function pickTop4() {
    const sorted = [...summary.videoLeaderboard].sort(
      (a, b) =>
        getRowCompareMetricValue(b, compareMetric) -
          getRowCompareMetricValue(a, compareMetric) || b.totalViews - a.totalViews
    );
    setSelectedIds(sorted.slice(0, 4).map((r) => r.videoId));
  }

  function pickLatest4() {
    const latest = [...summary.videoLeaderboard]
      .sort((a, b) => b.firstPublishedAtIso.localeCompare(a.firstPublishedAtIso))
      .slice(0, 4)
      .map((r) => r.videoId);
    setSelectedIds(latest);
  }

  function handleSelectPlatform(next: PlatformFilter) {
    setPlatformFilter(next);
    const cutoffKey = getCutoffDateKey(dateRange);
    const nextJobs = sliceAnalyticsJobsForDateRange(
      initialJobs.filter((job) => next === "ALL" || job.platform === next),
      cutoffKey
    );
    const nextLeaderboard = aggregateAnalyticsDashboard(nextJobs, undefined, {
      windowDays,
    }).videoLeaderboard;
    const available = new Set(nextLeaderboard.map((r) => r.videoId));
    const kept = selectedIds.filter((id) => available.has(id)).slice(0, 4);
    if (kept.length < 2 && nextLeaderboard.length >= 2) {
      setSelectedIds(
        nextLeaderboard.slice(0, Math.min(4, nextLeaderboard.length)).map((r) => r.videoId)
      );
    } else {
      setSelectedIds(kept);
    }
  }

  if (initialJobs.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="neutral"
            size="sm"
            nativeButton={false}
            render={<Link href="/analytics" />}
            className="font-bold"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to analytics</span>
          </Button>
        </div>

        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Video comparison
          </h1>
        </div>

        <div className="neo-card flex flex-col items-center justify-center gap-3 p-12 text-center">
          <GitCompareArrows className="size-8 text-foreground" aria-hidden="true" />
          <h2 className="text-lg font-bold text-foreground">No published videos to compare yet</h2>
          <p className="max-w-[46ch] text-xs text-muted-foreground">
            Publish at least 2 videos via Batch Compose and sync metrics in Analytics to compare
            side-by-side performance across YouTube, Facebook, Instagram, and TikTok.
          </p>
          <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
            <Send className="size-3.5" aria-hidden="true" />
            <span>Open batch compose</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      {/* Top Action Bar (matches /analytics/[videoId]) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="neutral"
          size="sm"
          nativeButton={false}
          render={<Link href="/analytics" />}
          className="font-bold"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to analytics</span>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          {activeSelectedIds.length >= 2 && (
            <Button
              type="button"
              variant="neutral"
              size="sm"
              onClick={handleCopyCompareLink}
              className="cursor-pointer font-bold"
            >
              <Copy className="size-3.5" aria-hidden="true" />
              <span>Copy link</span>
            </Button>
          )}
          <div
            role="tablist"
            aria-label="Filter comparison date range"
            className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
          >
          {RANGE_TABS.map((tab) => {
            const active = dateRange === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDateRange(tab.id)}
                className={
                  active
                    ? "h-8 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
          </div>
        </div>
      </div>

      {/* Title */}
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
          Video comparison
        </h1>
        <p className="text-sm text-muted-foreground">
          Compare 2 to 4 published videos side by side across all channels or focus on a single
          social platform.
        </p>
      </div>

      {/* Filter Bar: Per-Platform + Metric */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter comparison by platform"
          className="inline-flex max-w-full flex-wrap rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
        >
          {PLATFORM_TABS.map((tab) => {
            const active = platformFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectPlatform(tab.id)}
                className={
                  active
                    ? "h-8 rounded-base border-2 border-border bg-main px-2.5 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 rounded-base border-2 border-transparent px-2.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          role="tablist"
          aria-label="Select comparison metric"
          className="inline-flex max-w-full flex-wrap rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
        >
          {COMPARE_METRIC_TABS.map((tab) => {
            const active = compareMetric === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCompareMetric(tab.id)}
                className={
                  active
                    ? "h-8 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2-Column Comparison Workbench */}
      <div className="grid gap-6 xl:grid-cols-[310px_minmax(0,1fr)] items-start">
        {/* Left Sticky Video Picker */}
        <aside className="neo-card min-w-0 p-3.5 space-y-3 xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-foreground">Select videos</h2>
            <span className="tabular-num rounded-base border-2 border-border bg-main px-2 py-0.5 font-mono text-xs font-bold text-main-foreground">
              {activeSelectedIds.length} / 4
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="neutral"
              onClick={pickTop4}
              disabled={summary.videoLeaderboard.length === 0}
              className="h-7 flex-1 cursor-pointer text-[11px] font-bold"
            >
              Top 4
            </Button>
            <Button
              type="button"
              size="xs"
              variant="neutral"
              onClick={pickLatest4}
              disabled={summary.videoLeaderboard.length === 0}
              className="h-7 flex-1 cursor-pointer text-[11px] font-bold"
            >
              Latest 4
            </Button>
            <Button
              type="button"
              size="xs"
              variant="neutral"
              onClick={() => setSelectedIds([])}
              disabled={activeSelectedIds.length === 0}
              className="h-7 cursor-pointer text-[11px] font-bold"
            >
              Clear
            </Button>
          </div>

          {summary.videoLeaderboard.length > 5 && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter videos…"
                aria-label="Filter videos to compare"
                className="h-8 pl-8 text-xs"
              />
            </div>
          )}

          {summary.videoLeaderboard.length === 0 ? (
            <p className="rounded-base border-2 border-border bg-background px-3 py-2.5 text-xs text-muted-foreground">
              No published videos found for{" "}
              {platformFilter === "ALL" ? "this range" : PLATFORM_LABELS[platformFilter]}.
            </p>
          ) : filteredRows.length === 0 ? (
            <p className="rounded-base border-2 border-border bg-background px-3 py-2.5 text-xs text-muted-foreground">
              No videos match &ldquo;{searchQuery.trim()}&rdquo;.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[55vh] overflow-y-auto pr-0.5">
              {filteredRows.map((row, index) => {
                const checked = activeSelectedIds.includes(row.videoId);
                return (
                  <label
                    key={row.videoId}
                    className={
                      checked
                        ? "row-interactive flex cursor-pointer items-center gap-2.5 rounded-base border-2 border-border bg-accent/60 px-2.5 py-2 text-xs"
                        : "row-interactive flex cursor-pointer items-center gap-2.5 rounded-base border-2 border-border bg-background px-2.5 py-2 text-xs"
                    }
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleVideo(row.videoId)}
                      aria-label={`Select ${row.videoTitle}`}
                    />
                    <div className="media-frame h-9 w-6 shrink-0 rounded-base border border-border">
                      {row.thumbnail9x16Path ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/media/stream/${row.thumbnail9x16Path}`}
                          alt=""
                          loading={index < 6 ? "eager" : "lazy"}
                          fetchPriority={index === 0 ? "high" : undefined}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center">
                          <Film className="size-3 text-muted-foreground" aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div title={row.videoTitle} className="truncate font-bold text-foreground">
                        {row.videoTitle}
                      </div>
                      <div className="tabular-num flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate font-mono">
                          {row.videoLabel !== row.videoTitle
                            ? row.videoLabel
                            : row.durationMs != null
                              ? formatDurationMs(row.durationMs)
                              : "Published"}
                        </span>
                        <span className="shrink-0 font-mono font-bold text-foreground">
                          {formatCompareValue(
                            getRowCompareMetricValue(row, compareMetric),
                            compareMetric
                          )}
                        </span>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right Comparison Stage */}
        <section className="space-y-6 min-w-0">
          {comparisonDataset.length < 2 ? (
            <div className="neo-card flex flex-col items-center justify-center gap-3 p-12 text-center">
              <GitCompareArrows className="size-8 text-foreground" aria-hidden="true" />
              <h2 className="text-lg font-bold text-foreground">
                {summary.videoLeaderboard.length < 2
                  ? `Need at least 2 published videos${
                      platformFilter === "ALL" ? "" : ` on ${PLATFORM_LABELS[platformFilter]}`
                    }`
                  : comparisonDataset.length === 0
                    ? "Pick 2 to 4 videos to compare"
                    : "Pick at least 1 more video to compare"}
              </h2>
              <p className="max-w-[44ch] text-xs text-muted-foreground">
                {summary.videoLeaderboard.length < 2
                  ? "Switch platform filter to All or publish more videos on this channel."
                  : "Use the picker or quick presets (Top 4 / Latest 4) to compare views, likes, comments, and engagement rate side by side."}
              </p>
              {summary.videoLeaderboard.length >= 2 ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={pickTop4}
                  className="cursor-pointer font-bold"
                >
                  Compare top {Math.min(4, summary.videoLeaderboard.length)} videos
                </Button>
              ) : platformFilter !== "ALL" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="neutral"
                  onClick={() => handleSelectPlatform("ALL")}
                  className="cursor-pointer font-bold"
                >
                  Show all platforms
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              {/* Grouped / Per-Platform Bar Chart */}
              <CompareBarChartCard
                comparisonDataset={comparisonDataset}
                platformFilter={platformFilter}
                compareMetric={compareMetric}
                dateRange={dateRange}
                visiblePlatforms={visiblePlatforms}
              />

              {/* Side-by-Side Detail Cards */}
              <div className="grid gap-4 sm:grid-cols-2">
                {comparisonDataset.map((item, idx) => {
                  const full = rowById.get(item.videoId);
                  const singleMetric =
                    platformFilter !== "ALL" ? full?.platformMetrics[platformFilter] : null;
                  return (
                    <article
                      key={item.videoId}
                      className={`neo-card neo-enter neo-delay-${Math.min(idx + 1, 4)} min-w-0 p-4 space-y-3.5 text-xs`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {full?.thumbnail9x16Path && (
                            <div className="media-frame h-12 w-7 shrink-0 rounded-base border-2 border-border">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={`/api/media/stream/${full.thumbnail9x16Path}`}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            </div>
                          )}
                          <div className="min-w-0">
                            <Link
                              href={`/analytics/${item.videoId}`}
                              className="block truncate text-sm font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                            >
                              {item.videoTitle}
                            </Link>
                            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                              {item.videoLabel !== item.videoTitle && (
                                <span className="truncate font-mono">{item.videoLabel}</span>
                              )}
                              {full?.durationMs != null && (
                                <span className="tabular-num shrink-0 font-mono font-bold text-foreground">
                                  {formatDurationMs(full.durationMs)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleVideo(item.videoId)}
                          aria-label={`Remove ${item.videoTitle} from comparison`}
                          className="shrink-0 cursor-pointer rounded-base border border-border bg-background p-1 text-muted-foreground hover:bg-main hover:text-main-foreground"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      {platformFilter === "ALL" ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-base border-2 border-border bg-background p-2.5">
                          <div>
                            <div className="text-[11px] font-bold text-muted-foreground">YT</div>
                            <div className="tabular-num font-mono text-sm font-bold text-foreground">
                              {item.publishedPlatforms.YOUTUBE
                                ? formatCompareValue(item.YOUTUBE, compareMetric)
                                : "-"}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] font-bold text-muted-foreground">FB</div>
                            <div className="tabular-num font-mono text-sm font-bold text-foreground">
                              {item.publishedPlatforms.FACEBOOK
                                ? formatCompareValue(item.FACEBOOK, compareMetric)
                                : "-"}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] font-bold text-muted-foreground">IG</div>
                            <div className="tabular-num font-mono text-sm font-bold text-foreground">
                              {item.publishedPlatforms.INSTAGRAM
                                ? formatCompareValue(item.INSTAGRAM, compareMetric)
                                : "-"}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] font-bold text-muted-foreground">TT</div>
                            <div className="tabular-num font-mono text-sm font-bold text-foreground">
                              {item.publishedPlatforms.TIKTOK
                                ? formatCompareValue(item.TIKTOK, compareMetric)
                                : "-"}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 rounded-base border-2 border-border bg-background px-3 py-2">
                          <PlatformBadge platform={platformFilter} />
                          <span className="tabular-num font-mono text-base font-bold text-foreground">
                            {item.publishedPlatforms[platformFilter]
                              ? formatCompareValue(item[platformFilter], compareMetric)
                              : "-"}
                          </span>
                        </div>
                      )}

                      {full && (
                        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t-2 border-border pt-2.5">
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Views</dt>
                            <dd className="tabular-num font-mono font-bold text-foreground">
                              {formatCompactNumber(singleMetric?.views ?? full.totalViews)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Likes</dt>
                            <dd className="tabular-num font-mono font-bold text-foreground">
                              {formatCompactNumber(singleMetric?.likes ?? full.totalLikes)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Comments</dt>
                            <dd className="tabular-num font-mono font-bold text-foreground">
                              {formatCompactNumber(singleMetric?.comments ?? full.totalComments)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Eng.</dt>
                            <dd className="tabular-num font-mono font-bold text-foreground">
                              {(singleMetric?.engagementRate ?? full.engagementRate).toFixed(1)}%
                            </dd>
                          </div>
                        </dl>
                      )}

                      <div className="flex justify-end">
                        <Button
                          size="xs"
                          variant="neutral"
                          nativeButton={false}
                          render={<Link href={`/analytics/${item.videoId}`} />}
                          className="font-bold"
                        >
                          <span>Full video details</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
