"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  Film,
  FlaskConical,
  GitCompareArrows,
  Heart,
  History,
  ListChecks,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import type {
  VideoDetailPlatformJob,
  VideoExperimentEvent,
} from "@/app/(dashboard)/analytics/[videoId]/page";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import { Button } from "@/components/ui/button";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatBytes, formatDurationMs, formatJakartaDateTime } from "@/lib/time";
import {
  aggregateAnalyticsDashboard,
  ANALYTICS_PLATFORMS,
  type AnalyticsJobInput,
  type AnalyticsPlatform,
  type CompareMetricKey,
  computeEngagementRate,
  computeViewsPerDay,
  formatCompactNumber,
  groupDailySeriesByGranularity,
  resolveTrendBucketKey,
  type TrendGranularity,
} from "@/server/analytics/metrics";

const PLATFORM_BAR_COLORS: Record<AnalyticsPlatform, string> = {
  YOUTUBE: "var(--brand-yt-bg)",
  FACEBOOK: "var(--brand-fb-bg)",
  INSTAGRAM: "var(--brand-ig-bg)",
  TIKTOK: "var(--brand-tt-bg)",
};

const PLATFORM_LABELS: Record<AnalyticsPlatform, string> = {
  YOUTUBE: "YouTube",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  TIKTOK: "TikTok",
};

const COMPARE_METRIC_TABS: Array<{ id: CompareMetricKey; label: string }> = [
  { id: "views", label: "Views" },
  { id: "likes", label: "Likes" },
  { id: "comments", label: "Comments" },
  { id: "engagementRate", label: "Eng. %" },
];

const GRANULARITY_TABS: Array<{ id: TrendGranularity; label: string }> = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];

const platformChartConfig = {
  value: { label: "Metric", color: "var(--main)" },
  YOUTUBE: { label: "YouTube", color: "var(--brand-yt-bg)" },
  FACEBOOK: { label: "Facebook", color: "var(--brand-fb-bg)" },
  INSTAGRAM: { label: "Instagram", color: "var(--brand-ig-bg)" },
  TIKTOK: { label: "TikTok", color: "var(--brand-tt-bg)" },
} satisfies ChartConfig;

const stackedChartConfig = {
  YOUTUBE: { label: "YouTube", color: "var(--brand-yt-bg)" },
  FACEBOOK: { label: "Facebook", color: "var(--brand-fb-bg)" },
  INSTAGRAM: { label: "Instagram", color: "var(--brand-ig-bg)" },
  TIKTOK: { label: "TikTok", color: "var(--brand-tt-bg)" },
} satisfies ChartConfig;

function formatMetricLabel(value: number, metric: CompareMetricKey): string {
  if (metric === "engagementRate") return `${value.toFixed(1)}%`;
  return formatCompactNumber(value);
}

export function VideoAnalyticsDetailClient({
  video,
  analyticsJobs,
  platformJobs,
  experimentEvents = [],
  missingPlatforms,
  lastSyncedAt: initialLastSyncedAt,
}: {
  video: {
    id: string;
    title: string;
    label: string;
    originalName: string;
    storagePath: string;
    thumbnail9x16Path: string | null;
    thumbnail16x9Path: string | null;
    durationMs: number | null;
    width: number | null;
    height: number | null;
    fps: number | null;
    sizeBytes: number;
    createdAtIso: string;
  };
  analyticsJobs: AnalyticsJobInput[];
  platformJobs: VideoDetailPlatformJob[];
  experimentEvents?: VideoExperimentEvent[];
  missingPlatforms: AnalyticsPlatform[];
  lastSyncedAt: string | null;
}) {
  const router = useRouter();
  const [compareMetric, setCompareMetric] = useState<CompareMetricKey>("views");
  const [granularity, setGranularity] = useState<TrendGranularity>("daily");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(initialLastSyncedAt);

  const summary = useMemo(
    () => aggregateAnalyticsDashboard(analyticsJobs),
    [analyticsJobs]
  );

  const leaderboardRow = summary.videoLeaderboard[0] ?? null;

  const platformBarRows = useMemo(
    () =>
      ANALYTICS_PLATFORMS.map((platform) => {
        const agg = summary.byPlatform[platform];
        const value =
          compareMetric === "engagementRate"
            ? agg.engagementRate
            : agg[compareMetric];
        return {
          platform,
          label: PLATFORM_LABELS[platform],
          fill: PLATFORM_BAR_COLORS[platform],
          value,
        };
      }),
    [summary.byPlatform, compareMetric]
  );

  const groupedTrend = useMemo(
    () => groupDailySeriesByGranularity(summary.dailySeries, granularity),
    [summary.dailySeries, granularity]
  );

  const trendChartData = useMemo(() => {
    const raw = groupedTrend.map((point) => ({
      bucketKey: point.bucketKey,
      shortDate: point.label,
      views: point.views,
      YOUTUBE: point.byPlatform.YOUTUBE,
      FACEBOOK: point.byPlatform.FACEBOOK,
      INSTAGRAM: point.byPlatform.INSTAGRAM,
      TIKTOK: point.byPlatform.TIKTOK,
    }));
    if (raw.length === 1) {
      return [
        {
          bucketKey: "start",
          shortDate: "Start",
          views: 0,
          YOUTUBE: 0,
          FACEBOOK: 0,
          INSTAGRAM: 0,
          TIKTOK: 0,
        },
        raw[0],
      ];
    }
    return raw;
  }, [groupedTrend]);

  const experimentMarkers = useMemo(() => {
    if (experimentEvents.length === 0 || groupedTrend.length === 0) return [];
    const labelByBucket = new Map(groupedTrend.map((p) => [p.bucketKey, p.label]));
    const byShortDate = new Map<string, string[]>();
    for (const ev of experimentEvents) {
      const bucket = resolveTrendBucketKey(ev.dateKey, granularity);
      const shortDate = labelByBucket.get(bucket);
      if (!shortDate) continue;
      const tag =
        ev.thumbnailVariantLabel ||
        ev.titleVariantLabel ||
        (ev.fields.includes("thumbnail")
          ? "Thumb"
          : ev.fields.includes("title")
            ? "Title"
            : "Edit");
      const list = byShortDate.get(shortDate) ?? [];
      if (!list.includes(tag)) list.push(tag);
      byShortDate.set(shortDate, list);
    }
    return Array.from(byShortDate.entries()).map(([shortDate, tags]) => {
      const rawLabel = tags.length > 1 ? `${tags[0]} +${tags.length - 1}` : tags[0];
      return {
        shortDate,
        // Chart labels get one short line; full variant names stay in the event list below.
        label: rawLabel.length > 28 ? `${rawLabel.slice(0, 27)}…` : rawLabel,
      };
    });
  }, [experimentEvents, groupedTrend, granularity]);

  async function handleSyncMetrics() {
    setSyncing(true);
    try {
      const res = await fetch("/api/analytics/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: video.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        syncedJobs?: number;
        failedJobs?: number;
        syncedAt?: string;
        errors?: string[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error || "Failed to sync metrics.");
        return;
      }
      if (data.syncedAt) setLastSyncedAt(data.syncedAt);
      const synced = data.syncedJobs ?? 0;
      const failed = data.failedJobs ?? 0;
      const firstErr = data.errors?.[0];
      if (synced === 0 && (failed > 0 || firstErr)) {
        toast.error(firstErr ?? `Metrics sync failed for ${failed} posts.`);
      } else if (failed > 0 || (data.errors && data.errors.length > 0)) {
        toast.warning(
          `Synced ${synced} posts, ${failed} skipped.${firstErr ? ` ${firstErr}` : ""}`
        );
      } else {
        toast.success(`Synced metrics for ${synced} published ${synced === 1 ? "post" : "posts"}.`);
      }
      router.refresh();
    } catch {
      toast.error("Network error while syncing metrics.");
    } finally {
      setSyncing(false);
    }
  }

  const posterPath = video.thumbnail9x16Path || video.thumbnail16x9Path;
  const totalInteractions =
    summary.totals.likes +
    summary.totals.comments +
    summary.totals.shares +
    summary.totals.saves;

  const latestTrend = groupedTrend[groupedTrend.length - 1] ?? null;
  const prevTrend = groupedTrend.length >= 2 ? groupedTrend[groupedTrend.length - 2] : null;
  const deltaViews =
    latestTrend && prevTrend ? latestTrend.views - prevTrend.views : (latestTrend?.views ?? 0);

  return (
    <div className="space-y-8">
      {/* Top Action Bar */}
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

        <div className="flex flex-wrap items-center gap-2.5">
          {lastSyncedAt && (
            <span className="tabular-num text-xs text-muted-foreground">
              Synced {formatJakartaDateTime(lastSyncedAt)}
            </span>
          )}
          <Button
            variant="neutral"
            size="sm"
            nativeButton={false}
            render={<Link href={`/analytics/compare?videos=${video.id}`} />}
            className="font-bold"
          >
            <GitCompareArrows className="size-4" aria-hidden="true" />
            <span>Compare</span>
          </Button>
          <Button
            variant="neutral"
            size="sm"
            nativeButton={false}
            render={<Link href={`/history?q=${encodeURIComponent(video.label)}`} />}
            className="font-bold"
          >
            <History className="size-4" aria-hidden="true" />
            <span>History</span>
          </Button>
          {platformJobs.some(
            (j) =>
              j.status === "SCHEDULED" ||
              j.status === "READY" ||
              j.status === "PROCESSING" ||
              j.status === "RETRY_WAIT" ||
              j.status === "FAILED"
          ) && (
            <Button
              variant="neutral"
              size="sm"
              nativeButton={false}
              render={<Link href="/queue" />}
              className="font-bold"
            >
              <ListChecks className="size-4" aria-hidden="true" />
              <span>Queue</span>
            </Button>
          )}
          {missingPlatforms.length > 0 && (
            <Button
              variant="neutral"
              size="sm"
              nativeButton={false}
              render={<Link href={`/compose?videos=${video.id}`} />}
              className="font-bold"
            >
              <Send className="size-4" aria-hidden="true" />
              <span>Schedule missing ({missingPlatforms.length})</span>
            </Button>
          )}
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={handleSyncMetrics}
            disabled={syncing}
            className="cursor-pointer font-bold"
          >
            <RefreshCw
              className={`size-4 ${syncing ? "motion-safe:animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{syncing ? "Syncing…" : "Sync metrics"}</span>
          </Button>
        </div>
      </div>

      {/* Video Hero Card */}
      <section className="neo-card p-5">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Poster + Play Preview */}
          <div className="relative media-frame h-56 w-36 shrink-0 self-start rounded-base border-2 border-border shadow-shadow">
            {posterPath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/media/stream/${posterPath}`}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center">
                <Film className="size-8 text-muted-foreground" aria-hidden="true" />
              </div>
            )}
            <Button
              type="button"
              variant="default"
              size="icon-sm"
              onClick={() => setPreviewOpen(true)}
              aria-label={`Play preview of ${video.title}`}
              className="absolute right-2.5 bottom-2.5 cursor-pointer"
            >
              <Play className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="min-w-0 flex-1 space-y-4">
            <div className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight text-foreground md:text-3xl">
                {video.title}
              </h1>
              <div className="tabular-num flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <code className="font-mono font-bold text-foreground">{video.label}</code>
                <span>Duration {formatDurationMs(video.durationMs)}</span>
                {video.width && video.height && (
                  <span>
                    {video.width}×{video.height}
                    {video.fps ? ` (${video.fps} fps)` : ""}
                  </span>
                )}
                <span>{formatBytes(video.sizeBytes)}</span>
                {leaderboardRow && (
                  <span>First published {formatJakartaDateTime(leaderboardRow.firstPublishedAtIso)}</span>
                )}
              </div>
            </div>

            {/* Direct Published Links */}
            {(() => {
              const publishedLinks = ANALYTICS_PLATFORMS.flatMap((platform) =>
                platformJobs
                  .filter((j) => j.platform === platform && j.status === "PUBLISHED" && j.publishedUrl)
                  .map((job) => ({ platform, job }))
              );
              if (publishedLinks.length === 0) return null;
              return (
                <div className="flex flex-wrap items-center gap-2">
                  {publishedLinks.map(({ platform, job }) => (
                    <Button
                      key={job.jobId}
                      size="xs"
                      variant="neutral"
                      nativeButton={false}
                      render={<a href={job.publishedUrl!} target="_blank" rel="noreferrer" />}
                      className="font-bold"
                    >
                      <span>Open {PLATFORM_LABELS[platform]}</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </Button>
                  ))}
                </div>
              );
            })()}

            {/* 4 Hero KPIs */}
            <div className="grid gap-3 grid-cols-2 xl:grid-cols-4 pt-1">
              <div className="rounded-base border-2 border-border bg-background p-3.5 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>Total views</span>
                  <Eye className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="tabular-num font-heading text-2xl font-bold text-foreground">
                  {formatCompactNumber(summary.totals.views)}
                </div>
                <div className="tabular-num text-[11px] text-muted-foreground">
                  {leaderboardRow
                    ? `${leaderboardRow.viewsPerDay.toFixed(1)} views / day`
                    : "No snapshots yet"}
                </div>
              </div>

              <div className="rounded-base border-2 border-border bg-background p-3.5 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>Total likes</span>
                  <Heart className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="tabular-num font-heading text-2xl font-bold text-foreground">
                  {formatCompactNumber(summary.totals.likes)}
                </div>
                <div className="tabular-num text-[11px] text-muted-foreground">
                  {formatCompactNumber(summary.totals.saves)} saves,{" "}
                  {formatCompactNumber(summary.totals.shares)} shares
                </div>
              </div>

              <div className="rounded-base border-2 border-border bg-background p-3.5 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>Comments</span>
                  <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="tabular-num font-heading text-2xl font-bold text-foreground">
                  {formatCompactNumber(summary.totals.comments)}
                </div>
                <div className="tabular-num text-[11px] text-muted-foreground">
                  {formatCompactNumber(totalInteractions)} total interactions
                </div>
              </div>

              <div className="rounded-base border-2 border-border bg-background p-3.5 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>Engagement</span>
                  <TrendingUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="tabular-num font-heading text-2xl font-bold text-foreground">
                  {summary.totals.engagementRate.toFixed(1)}%
                </div>
                <div className="tabular-num text-[11px] text-muted-foreground">
                  Across {summary.totals.posts}{" "}
                  {summary.totals.posts === 1 ? "platform" : "platforms"}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Charts Split: Platform Metric Comparison + Video Views Trend */}
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="neo-card p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground">
                Platform comparison
              </h2>
              <p className="text-xs text-muted-foreground">
                Side-by-side performance for this video
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Select platform comparison metric"
              className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-background p-0.5 gap-0.5"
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
                        ? "h-7 rounded-base border-2 border-border bg-main px-2.5 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                        : "h-7 rounded-base border-2 border-transparent px-2.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                    }
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <ChartContainer config={platformChartConfig} className="h-[240px] w-full aspect-auto">
            <BarChart
              accessibilityLayer
              data={platformBarRows}
              margin={{ top: 24, right: 8, left: 0, bottom: 0 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                tickMargin={10}
                axisLine={false}
                tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                allowDecimals={compareMetric === "engagementRate"}
                tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
                tickFormatter={(v) => formatMetricLabel(Number(v ?? 0), compareMetric)}
              />
              <ChartTooltip
                cursor={{ fill: "var(--muted)", fillOpacity: 0.35 }}
                content={<ChartTooltipContent nameKey="platform" />}
              />
              <Bar dataKey="value" radius={4} maxBarSize={68}>
                {platformBarRows.map((row) => (
                  <Cell
                    key={row.platform}
                    fill={row.value > 0 ? row.fill : "var(--muted)"}
                  />
                ))}
                <LabelList
                  dataKey="value"
                  position="top"
                  offset={8}
                  fontSize={13}
                  fontWeight={700}
                  fill="var(--foreground)"
                  className="tabular-num fill-foreground font-mono font-bold"
                  formatter={(v: unknown) =>
                    formatMetricLabel(Number(v ?? 0), compareMetric)
                  }
                />
              </Bar>
            </BarChart>
          </ChartContainer>
        </section>

        <section className="neo-card p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground">
                Video views trend
              </h2>
              <p className="text-xs text-muted-foreground">
                Stacked by platform (Asia/Jakarta)
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Video trend interval"
              className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-background p-0.5 gap-0.5"
            >
              {GRANULARITY_TABS.map((tab) => {
                const active = granularity === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setGranularity(tab.id)}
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
          </div>

          {trendChartData.length === 0 ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center px-4">
              <p className="text-sm font-bold text-foreground">No snapshots for this video yet</p>
              <p className="text-xs text-muted-foreground max-w-[36ch]">
                Click Sync metrics above to capture views across published channels.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <ChartContainer config={stackedChartConfig} className="h-[240px] w-full aspect-auto">
                <AreaChart
                  accessibilityLayer
                  data={trendChartData}
                  margin={{ top: 12, left: 12, right: 12, bottom: 0 }}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="shortDate"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    allowDecimals={false}
                    tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
                    tickFormatter={(v) => formatCompactNumber(Number(v ?? 0))}
                  />
                  <ChartTooltip
                    cursor={{ stroke: "var(--border)", strokeWidth: 1.5, strokeDasharray: "4 4" }}
                    content={<ChartTooltipContent indicator="dot" />}
                  />
                  <Area
                    dataKey="TIKTOK"
                    type="linear"
                    fill="var(--color-TIKTOK)"
                    stroke="var(--border)"
                    strokeWidth={2}
                    isAnimationActive={true}
                    animationDuration={280}
                    animationEasing="ease-out"
                    activeDot={{
                      fill: "var(--chart-active-dot)",
                      stroke: "var(--border)",
                      strokeWidth: 2,
                      r: 4,
                    }}
                    stackId="a"
                  />
                  <Area
                    dataKey="INSTAGRAM"
                    type="linear"
                    fill="var(--color-INSTAGRAM)"
                    stroke="var(--border)"
                    strokeWidth={2}
                    isAnimationActive={true}
                    animationDuration={280}
                    animationEasing="ease-out"
                    activeDot={{
                      fill: "var(--chart-active-dot)",
                      stroke: "var(--border)",
                      strokeWidth: 2,
                      r: 4,
                    }}
                    stackId="a"
                  />
                  <Area
                    dataKey="FACEBOOK"
                    type="linear"
                    fill="var(--color-FACEBOOK)"
                    stroke="var(--border)"
                    strokeWidth={2}
                    isAnimationActive={true}
                    animationDuration={280}
                    animationEasing="ease-out"
                    activeDot={{
                      fill: "var(--chart-active-dot)",
                      stroke: "var(--border)",
                      strokeWidth: 2,
                      r: 4,
                    }}
                    stackId="a"
                  />
                  <Area
                    dataKey="YOUTUBE"
                    type="linear"
                    fill="var(--color-YOUTUBE)"
                    stroke="var(--border)"
                    strokeWidth={2}
                    isAnimationActive={true}
                    animationDuration={280}
                    animationEasing="ease-out"
                    activeDot={{
                      fill: "var(--chart-active-dot)",
                      stroke: "var(--border)",
                      strokeWidth: 2,
                      r: 4,
                    }}
                    stackId="a"
                  />
                  <ChartLegend content={<ChartLegendContent />} />
                  {experimentMarkers.map((marker) => {
                    const isLastMarker =
                      marker.shortDate ===
                      trendChartData[trendChartData.length - 1]?.shortDate;
                    return (
                      <ReferenceLine
                        key={marker.shortDate}
                        x={marker.shortDate}
                        stroke="var(--foreground)"
                        strokeWidth={2}
                        strokeDasharray="4 3"
                        label={{
                          value: marker.label,
                          // Edge-aware placement: first/middle markers label to the
                          // right of the line so text never spills over Y-axis ticks.
                          position: isLastMarker ? "insideTopRight" : "insideTopLeft",
                          dx: isLastMarker ? 0 : 6,
                          dy: 6,
                          fill: "var(--foreground)",
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />
                    );
                  })}
                </AreaChart>
              </ChartContainer>

              {latestTrend && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-border pt-3 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-foreground">
                    <span className="tabular-num">
                      {groupedTrend.length === 1
                        ? `First period: ${formatCompactNumber(latestTrend.views)} views`
                        : `${deltaViews >= 0 ? "+" : ""}${formatCompactNumber(deltaViews)} views since ${prevTrend!.label}`}
                    </span>
                    {deltaViews < 0 ? (
                      <TrendingDown className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                    ) : (
                      <TrendingUp className="size-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <span className="tabular-num text-muted-foreground">
                    {groupedTrend.length === 1
                      ? latestTrend.label
                      : `${groupedTrend[0].label} - ${latestTrend.label}`}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Title & Thumbnail Experiment Timeline */}
      {experimentEvents.length > 0 && (
        <section aria-label="Title and thumbnail experiments" className="neo-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="size-4 text-foreground" aria-hidden="true" />
              <h2 className="text-base font-bold tracking-tight text-foreground">
                Title &amp; thumbnail experiments ({experimentEvents.length})
              </h2>
            </div>
            <Link
              href={`/history?q=${encodeURIComponent(video.label)}`}
              className="text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
            >
              View full revision history
            </Link>
          </div>
          <div className="divide-y-2 divide-border border-t-2 border-border">
            {[...experimentEvents].reverse().map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PlatformBadge platform={ev.platform} />
                    <span className="tabular-num font-mono font-bold text-muted-foreground">
                      {formatJakartaDateTime(ev.updatedAtIso)}
                    </span>
                    {ev.titleVariantLabel && (
                      <span className="pill-info rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                        {ev.titleVariantLabel}
                      </span>
                    )}
                    {ev.thumbnailVariantLabel && (
                      <span className="pill-warning rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                        {ev.beforeThumbnailLabel &&
                        ev.beforeThumbnailLabel !== ev.thumbnailVariantLabel
                          ? `${ev.beforeThumbnailLabel} -> ${ev.thumbnailVariantLabel}`
                          : ev.thumbnailVariantLabel}
                      </span>
                    )}
                    <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                      {ev.fields.join(", ")}
                    </span>
                  </div>
                  {ev.fields.includes("title") && ev.afterTitle && ev.afterTitle !== ev.beforeTitle && (
                    <p className="text-muted-foreground">
                      <span className="line-through opacity-75">{ev.beforeTitle || "(untitled)"}</span>{" "}
                      <span className="font-bold text-foreground">to {ev.afterTitle}</span>
                    </p>
                  )}
                </div>
                {ev.viewsAfterDelta !== null && (
                  <div className="shrink-0 text-right">
                    <div
                      className={
                        ev.viewsAfterDelta >= 0
                          ? "pill-success inline-block rounded-base px-2 py-0.5 font-sans text-[11px] font-bold tabular-num"
                          : "pill-error inline-block rounded-base px-2 py-0.5 font-sans text-[11px] font-bold tabular-num"
                      }
                    >
                      {ev.viewsAfterDelta >= 0 ? "+" : ""}
                      {formatCompactNumber(ev.viewsAfterDelta)} views after
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Per-Platform Deep Breakdown Cards */}
      <section aria-label="Per-platform breakdown" className="space-y-3">
        <h2 className="text-xl font-bold tracking-tight text-foreground">
          Per-platform breakdown &amp; published metadata
        </h2>

        <div className="grid gap-5 lg:grid-cols-2">
          {ANALYTICS_PLATFORMS.flatMap((platform) => {
            const jobsForPlatform = platformJobs.filter((j) => j.platform === platform);

            if (jobsForPlatform.length === 0) {
              return [
                <div
                  key={platform}
                  className="neo-card p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <PlatformBadge platform={platform} />
                    <span className="pill-neutral rounded-base px-2 py-0.5 text-xs font-bold">
                      Not posted
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    This video has not been published to {PLATFORM_LABELS[platform]} yet.
                  </p>
                  <div>
                    <Button
                      size="xs"
                      variant="default"
                      nativeButton={false}
                      render={<Link href={`/compose?videos=${video.id}&platform=${platform}`} />}
                      className="font-bold"
                    >
                      <Send className="size-3.5" aria-hidden="true" />
                      <span>Schedule on {PLATFORM_LABELS[platform]}</span>
                    </Button>
                  </div>
                </div>,
              ];
            }

            return jobsForPlatform.map((job) => {
              const latest = job.snapshots[job.snapshots.length - 1] ?? null;
              const engRate = latest ? computeEngagementRate(latest) : 0;
              const vpd = latest ? computeViewsPerDay(latest.views, job.scheduledAtIso) : 0;

              return (
                <article key={job.jobId} className="neo-card overflow-hidden flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border bg-background px-4 py-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <PlatformBadge platform={platform} />
                      <PublishStatusBadge status={job.status} />
                    </div>
                    {job.publishedUrl && (
                      <a
                        href={job.publishedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                      >
                        <span>Open</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="font-bold text-foreground truncate">
                          {job.accountName ?? PLATFORM_LABELS[platform]}
                        </span>
                        <span className="tabular-num font-mono">
                          {formatJakartaDateTime(job.scheduledAtIso)}
                        </span>
                      </div>

                      {job.status !== "PUBLISHED" && !latest ? (
                        <div className="rounded-base border-2 border-border bg-background p-3 text-xs text-muted-foreground">
                          Metrics will appear after this post is published and synced.
                        </div>
                      ) : (
                        <dl className="tabular-num grid grid-cols-3 gap-2 rounded-base border-2 border-border bg-background p-3 text-xs">
                          <div>
                            <dt className="text-muted-foreground">Views</dt>
                            <dd className="font-mono text-sm font-bold text-foreground">
                              {formatCompactNumber(latest?.views ?? 0)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Likes</dt>
                            <dd className="font-mono text-sm font-bold text-foreground">
                              {formatCompactNumber(latest?.likes ?? 0)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Comments</dt>
                            <dd className="font-mono text-sm font-bold text-foreground">
                              {formatCompactNumber(latest?.comments ?? 0)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Views/day</dt>
                            <dd className="font-mono font-bold text-foreground">
                              {vpd.toFixed(1)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Reach</dt>
                            <dd className="font-mono font-bold text-foreground">
                              {latest && latest.reach > 0 ? formatCompactNumber(latest.reach) : "-"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Eng.</dt>
                            <dd className="font-mono font-bold text-foreground">
                              {engRate.toFixed(1)}%
                            </dd>
                          </div>
                          {latest && latest.impressions != null && (
                            <div>
                              <dt className="text-muted-foreground">Impressions</dt>
                              <dd className="font-mono font-bold text-foreground">
                                {formatCompactNumber(latest.impressions)}
                              </dd>
                            </div>
                          )}
                          {latest && latest.ctr != null && (
                            <div>
                              <dt className="text-muted-foreground">CTR</dt>
                              <dd className="font-mono font-bold text-foreground">
                                {latest.ctr.toFixed(2)}%
                              </dd>
                            </div>
                          )}
                          {latest && latest.avgViewPercentage != null && (
                            <div>
                              <dt className="text-muted-foreground">Avg view</dt>
                              <dd className="font-mono font-bold text-foreground">
                                {latest.avgViewPercentage.toFixed(1)}%
                              </dd>
                            </div>
                          )}
                          {latest && latest.avgViewDurationSec != null && (
                            <div>
                              <dt className="text-muted-foreground">Avg duration</dt>
                              <dd className="font-mono font-bold text-foreground">
                                {`${Math.floor(latest.avgViewDurationSec / 60)}:${String(
                                  Math.floor(latest.avgViewDurationSec % 60)
                                ).padStart(2, "0")}`}
                              </dd>
                            </div>
                          )}
                          {latest && (latest.shares > 0 || latest.saves > 0) && (
                            <>
                              <div>
                                <dt className="text-muted-foreground">Shares</dt>
                                <dd className="font-mono font-bold text-foreground">
                                  {formatCompactNumber(latest.shares)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">Saves</dt>
                                <dd className="font-mono font-bold text-foreground">
                                  {formatCompactNumber(latest.saves)}
                                </dd>
                              </div>
                            </>
                          )}
                        </dl>
                      )}
                      {job.platform === "YOUTUBE" &&
                        (!latest || latest.avgViewPercentage == null) && (
                          <div className="text-xs text-muted-foreground">
                            Extended retention metrics (avg view %) appear after a successful
                            Analytics sync — reconnect Google with the Analytics scope, then Sync.
                          </div>
                        )}

                      <div className="space-y-1.5 text-xs">
                        {job.title && (
                          <div>
                            <span className="font-bold text-muted-foreground">Title: </span>
                            <span className="font-bold text-foreground">{job.title}</span>
                          </div>
                        )}
                        <div>
                          <span className="font-bold text-muted-foreground">Caption: </span>
                          <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-foreground">
                            {job.caption}
                          </p>
                        </div>
                        {job.pinnedComment && (
                          <div className="border-t-2 border-border pt-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-muted-foreground">First comment</span>
                              {job.commentStatus === "POSTED" && (
                                <span className="pill-success rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                  Commented
                                </span>
                              )}
                              {job.commentStatus === "SKIPPED" && (
                                <span
                                  title={job.commentError ?? undefined}
                                  className="text-[11px] font-medium text-muted-foreground"
                                >
                                  No auto-comment
                                </span>
                              )}
                              {job.commentStatus === "FAILED" && (
                                <span
                                  title={job.commentError ?? undefined}
                                  className="pill-error rounded-base px-1.5 py-0.5 text-[11px] font-bold"
                                >
                                  Failed
                                </span>
                              )}
                            </div>
                            <p className="line-clamp-2 text-muted-foreground">{job.pinnedComment}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            });
          })}
        </div>
      </section>

      {/* Video Preview Modal */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">{video.title}</DialogTitle>
          </DialogHeader>
          <div className="rounded-base border-2 border-border bg-secondary-background overflow-hidden flex justify-center">
            <video
              controls
              poster={posterPath ? `/api/media/stream/${posterPath}` : undefined}
              className="max-h-[64vh] w-auto"
              src={`/api/media/stream/${video.storagePath}`}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
