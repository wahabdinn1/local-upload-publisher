"use client";

import { memo, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  GitCompareArrows,
  Info,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import { KpiSparkline } from "@/components/kpi-sparkline";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDurationMs, formatJakartaDateTime } from "@/lib/time";
import {
  aggregateAnalyticsDashboard,
  ANALYTICS_PLATFORMS,
  type AnalyticsJobInput,
  type AnalyticsPlatform,
  buildPaginationItems,
  computeEngagementRate,
  type DailySeriesPoint,
  formatCompactNumber,
  groupDailySeriesByGranularity,
  type PlatformAggregate,
  sliceAnalyticsJobsForDateRange,
  toJakartaDateKey,
  type TrendGranularity,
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

const GRANULARITY_TABS: Array<{ id: TrendGranularity; label: string }> = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];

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

type SortField =
  | "totalViews"
  | "firstPublishedAtIso"
  | "viewsPerDay"
  | "totalLikes"
  | "engagementRate";

const PAGE_SIZE_LABELS: Record<string, string> = {
  "10": "10 / page",
  "25": "25 / page",
  "50": "50 / page",
};

function formatViewsPerDay(value: number): string {
  if (value >= 100) return formatCompactNumber(Math.round(value));
  return value.toFixed(1);
}

function formatPublishedDateWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function getCutoffDateKey(range: DateRangeFilter): string | null {
  if (range === "ALL") return null;
  const days = range === "7d" ? 7 : 30;
  const cutoff = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
  return toJakartaDateKey(cutoff);
}

const platformChartConfig = {
  views: {
    label: "Views",
    color: "var(--main)",
  },
  YOUTUBE: {
    label: "YouTube",
    color: "var(--brand-yt-bg)",
  },
  FACEBOOK: {
    label: "Facebook",
    color: "var(--brand-fb-bg)",
  },
  INSTAGRAM: {
    label: "Instagram",
    color: "var(--brand-ig-bg)",
  },
  TIKTOK: {
    label: "TikTok",
    color: "var(--brand-tt-bg)",
  },
} satisfies ChartConfig;

const dailyStackedChartConfig = {
  YOUTUBE: {
    label: "YouTube",
    color: "var(--brand-yt-bg)",
  },
  FACEBOOK: {
    label: "Facebook",
    color: "var(--brand-fb-bg)",
  },
  INSTAGRAM: {
    label: "Instagram",
    color: "var(--brand-ig-bg)",
  },
  TIKTOK: {
    label: "TikTok",
    color: "var(--brand-tt-bg)",
  },
} satisfies ChartConfig;

const PlatformShareDonut = memo(function PlatformShareDonut({
  byPlatform,
  totalViews,
}: {
  byPlatform: Record<AnalyticsPlatform, PlatformAggregate>;
  totalViews: number;
}) {
  const rows = ANALYTICS_PLATFORMS.map((platform) => {
    const agg = byPlatform[platform];
    const share = totalViews > 0 ? Math.round((agg.views / totalViews) * 100) : 0;
    return {
      platform,
      label: PLATFORM_LABELS[platform],
      fill: PLATFORM_BAR_COLORS[platform],
      share,
      ...agg,
    };
  });

  const nonZeroSlices = rows.filter((r) => r.views > 0);
  const pieData =
    nonZeroSlices.length > 0
      ? nonZeroSlices
      : [{ platform: "YOUTUBE" as AnalyticsPlatform, label: "No views yet", views: 1, fill: "var(--muted)", share: 0 }];

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <div className="relative mx-auto h-[210px] w-full max-w-[240px]">
        <ChartContainer config={platformChartConfig} className="h-[210px] w-full aspect-auto">
          <PieChart>
            <ChartTooltip
              content={<ChartTooltipContent nameKey="platform" hideLabel />}
            />
            <Pie
              data={pieData}
              dataKey="views"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius={58}
              outerRadius={90}
              paddingAngle={nonZeroSlices.length > 1 ? 1.5 : 0}
              stroke="var(--border)"
              strokeWidth={2}
              isAnimationActive={true}
              animationDuration={280}
              animationEasing="ease-out"
            >
              {pieData.map((entry) => (
                <Cell key={entry.label} fill={entry.fill} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="tabular-num font-heading text-2xl font-bold leading-none text-foreground">
            {formatCompactNumber(totalViews)}
          </span>
          <span className="mt-1 text-xs font-medium text-muted-foreground">total views</span>
        </div>
      </div>

      <div className="divide-y-2 divide-border border-t-2 border-border pt-2">
        {rows.map((row) => (
          <div
            key={row.platform}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="size-3 shrink-0 rounded-[2px] border-2 border-border"
                style={{ backgroundColor: row.fill }}
                aria-hidden="true"
              />
              <span className="font-bold text-foreground">{row.label}</span>
              <span className="tabular-num whitespace-nowrap text-muted-foreground">
                ({row.posts})
              </span>
            </div>
            <div className="tabular-num flex items-center gap-3 text-foreground">
              <span className="font-mono font-bold whitespace-nowrap">
                {formatCompactNumber(row.views)}
              </span>
              <span className="w-9 text-right font-mono font-bold text-muted-foreground whitespace-nowrap">
                {row.share}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});

const ViewsTrendChart = memo(function ViewsTrendChart({
  series,
  granularity,
}: {
  series: DailySeriesPoint[];
  granularity: TrendGranularity;
}) {
  const grouped = useMemo(
    () => groupDailySeriesByGranularity(series, granularity),
    [series, granularity]
  );

  if (grouped.length === 0) {
    return (
      <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center px-4">
        <p className="text-sm font-bold text-foreground">No metric snapshots recorded yet</p>
        <p className="text-xs text-muted-foreground max-w-[38ch]">
          Click Sync metrics above to pull current views, likes, and comments from YouTube,
          Facebook, Instagram, and TikTok.
        </p>
      </div>
    );
  }

  const rawPoints = grouped.map((point) => ({
    bucketKey: point.bucketKey,
    shortDate: point.label,
    views: point.views,
    YOUTUBE: point.byPlatform.YOUTUBE,
    FACEBOOK: point.byPlatform.FACEBOOK,
    INSTAGRAM: point.byPlatform.INSTAGRAM,
    TIKTOK: point.byPlatform.TIKTOK,
  }));

  // AreaChart requires at least 2 points to render filled stacked areas; prepend a Start baseline when only 1 period exists
  const chartData =
    rawPoints.length === 1
      ? [
          {
            bucketKey: "start",
            shortDate: "Start",
            views: 0,
            YOUTUBE: 0,
            FACEBOOK: 0,
            INSTAGRAM: 0,
            TIKTOK: 0,
          },
          rawPoints[0],
        ]
      : rawPoints;

  const latestPoint = grouped[grouped.length - 1];
  const prevPoint = grouped.length >= 2 ? grouped[grouped.length - 2] : null;
  const deltaViews = prevPoint ? latestPoint.views - prevPoint.views : latestPoint.views;
  const periodNoun =
    granularity === "daily" ? "day" : granularity === "weekly" ? "week" : "month";

  return (
    <div className="space-y-3">
      <ChartContainer config={dailyStackedChartConfig} className="h-[290px] w-full aspect-auto">
        <AreaChart
          accessibilityLayer
          data={chartData}
          margin={{
            top: 12,
            left: 8,
            right: 12,
            bottom: 0,
          }}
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
            width={46}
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
        </AreaChart>
      </ChartContainer>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-border pt-3 text-xs">
        <div className="flex items-center gap-1.5 font-bold text-foreground">
          <span className="tabular-num">
            {grouped.length === 1
              ? `First ${periodNoun}: ${formatCompactNumber(latestPoint.views)} total views`
              : `${deltaViews >= 0 ? "+" : ""}${formatCompactNumber(deltaViews)} views since ${prevPoint!.label}`}
          </span>
          {deltaViews < 0 ? (
            <TrendingDown className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
          ) : (
            <TrendingUp className="size-3.5 shrink-0" aria-hidden="true" />
          )}
        </div>
        <span className="tabular-num text-muted-foreground">
          {grouped.length === 1
            ? `${latestPoint.label} (updates every ${periodNoun})`
            : `${grouped[0].label} - ${latestPoint.label}`}
        </span>
      </div>
    </div>
  );
});

export function AnalyticsClient({
  initialJobs,
  lastSyncedAt: initialLastSyncedAt,
  instagramInsightsLimited: initialIgLimited,
}: {
  initialJobs: AnalyticsJobInput[];
  lastSyncedAt: string | null;
  instagramInsightsLimited: boolean;
}) {
  const router = useRouter();
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("ALL");
  const [dateRange, setDateRange] = useState<DateRangeFilter>("30d");
  const [trendGranularity, setTrendGranularity] = useState<TrendGranularity>("daily");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("totalViews");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [pageSize, setPageSize] = useState<number>(10);
  const [page, setPage] = useState<number>(1);
  const [syncing, setSyncing] = useState(false);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(initialLastSyncedAt);
  const [instagramInsightsLimited, setInstagramInsightsLimited] =
    useState<boolean>(initialIgLimited);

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

  const visiblePlatformColumns: readonly AnalyticsPlatform[] = useMemo(
    () => (platformFilter === "ALL" ? ANALYTICS_PLATFORMS : [platformFilter]),
    [platformFilter]
  );

  function toggleCompareSelect(videoId: string) {
    setSelectedCompareIds((prev) => {
      if (prev.includes(videoId)) return prev.filter((id) => id !== videoId);
      if (prev.length >= 4) {
        toast.info("Select up to 4 videos at a time to compare.");
        return prev;
      }
      return [...prev, videoId];
    });
  }

  const sortedLeaderboard = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const rows = query
      ? summary.videoLeaderboard.filter(
          (row) =>
            row.videoTitle.toLowerCase().includes(query) ||
            row.videoLabel.toLowerCase().includes(query)
        )
      : [...summary.videoLeaderboard];

    const dir = sortDir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      if (sortBy === "firstPublishedAtIso") {
        return a.firstPublishedAtIso.localeCompare(b.firstPublishedAtIso) * dir;
      }
      const diff = (a[sortBy] - b[sortBy]) * dir;
      if (diff !== 0) return diff;
      return b.totalViews - a.totalViews;
    });
    return rows;
  }, [summary.videoLeaderboard, searchQuery, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedLeaderboard.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStartIndex = (safePage - 1) * pageSize;
  const pagedLeaderboard = useMemo(
    () => sortedLeaderboard.slice(pageStartIndex, pageStartIndex + pageSize),
    [sortedLeaderboard, pageStartIndex, pageSize]
  );

  function toggleSort(field: SortField) {
    setPage(1);
    if (sortBy === field) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(field);
      setSortDir("desc");
    }
  }

  function renderSortIcon(field: SortField) {
    if (sortBy !== field) {
      return <ArrowUpDown className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />;
    }
    return sortDir === "desc" ? (
      <ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />
    ) : (
      <ArrowUp className="size-3.5 shrink-0" aria-hidden="true" />
    );
  }

  const hasInstagramJobs = useMemo(
    () => initialJobs.some((j) => j.platform === "INSTAGRAM"),
    [initialJobs]
  );

  async function handleSyncMetrics() {
    setSyncing(true);
    try {
      const res = await fetch("/api/analytics/sync", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        syncedJobs?: number;
        failedJobs?: number;
        instagramInsightsLimited?: boolean;
        syncedAt?: string;
        errors?: string[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error || "Failed to sync metrics.");
        return;
      }
      if (data.syncedAt) setLastSyncedAt(data.syncedAt);
      if (typeof data.instagramInsightsLimited === "boolean") {
        setInstagramInsightsLimited(data.instagramInsightsLimited);
      }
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
        toast.success(`Synced metrics for ${synced} published posts.`);
      }
      router.refresh();
    } catch {
      toast.error("Network error while syncing metrics.");
    } finally {
      setSyncing(false);
    }
  }

  const kpiCards = useMemo(() => {
    const computeSeriesDelta = (
      values: number[]
    ): { label: string; positive: boolean; neutral: boolean } => {
      if (values.length < 2) {
        return { label: "Live", positive: true, neutral: true };
      }
      const prev = values[values.length - 2];
      const curr = values[values.length - 1];
      if (prev <= 0 && curr <= 0) {
        return { label: "0%", positive: true, neutral: true };
      }
      if (prev <= 0) {
        return { label: `+${formatCompactNumber(curr)}`, positive: true, neutral: false };
      }
      const pct = ((curr - prev) / prev) * 100;
      const rounded = Math.round(pct * 10) / 10;
      if (rounded === 0) return { label: "0.0%", positive: true, neutral: true };
      return {
        label: `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}%`,
        positive: rounded > 0,
        neutral: false,
      };
    };

    const viewsSpark = summary.dailySeries.map((p) => p.views);
    const likesSpark = summary.dailySeries.map((p) => p.likes);
    const commentsSpark = summary.dailySeries.map((p) => p.comments);
    const engagementSpark = summary.dailySeries.map((p) => computeEngagementRate(p));

    const rangeDetail =
      dateRange === "7d"
        ? "Last 7d growth"
        : dateRange === "30d"
          ? "Last 30d growth"
          : "All-time";

    return [
      {
        label: "Total views",
        value: formatCompactNumber(summary.totals.views),
        detail: `${rangeDetail} · ${summary.totals.posts} ${summary.totals.posts === 1 ? "post" : "posts"}`,
        spark: viewsSpark,
        sparkFill: "var(--chart-5)",
        delta: computeSeriesDelta(viewsSpark),
      },
      {
        label: "Total likes",
        value: formatCompactNumber(summary.totals.likes),
        detail:
          summary.totals.saves + summary.totals.shares > 0
            ? `${formatCompactNumber(summary.totals.saves)} ${summary.totals.saves === 1 ? "save" : "saves"}, ${formatCompactNumber(summary.totals.shares)} ${summary.totals.shares === 1 ? "share" : "shares"}`
            : "Across active filter",
        spark: likesSpark,
        sparkFill: "var(--chart-1)",
        delta: computeSeriesDelta(likesSpark),
      },
      {
        label: "Total comments",
        value: formatCompactNumber(summary.totals.comments),
        detail: "Audience replies",
        spark: commentsSpark,
        sparkFill: "var(--chart-4)",
        delta: computeSeriesDelta(commentsSpark),
      },
      {
        label: "Engagement rate",
        value: `${summary.totals.engagementRate.toFixed(1)}%`,
        detail: "Interactions per view",
        spark: engagementSpark,
        sparkFill: "var(--brand-ig-bg)",
        delta: computeSeriesDelta(engagementSpark),
      },
    ];
  }, [summary, dateRange]);

  return (
    <div className="space-y-8">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Analytics
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>
              Views, likes, comments, and engagement across YouTube, Facebook, Instagram, and TikTok.
            </span>
            {lastSyncedAt && (
              <span className="tabular-num text-xs text-muted-foreground">
                Last synced {formatJakartaDateTime(lastSyncedAt)}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:ml-auto">
          <Button
            variant="neutral"
            size="sm"
            nativeButton={false}
            render={
              <Link
                href={
                  selectedCompareIds.length > 0
                    ? `/analytics/compare?videos=${encodeURIComponent(selectedCompareIds.join(","))}`
                    : "/analytics/compare"
                }
              />
            }
            className="font-bold"
          >
            <GitCompareArrows className="size-4" aria-hidden="true" />
            <span>
              {selectedCompareIds.length > 0
                ? `Compare selected (${selectedCompareIds.length})`
                : "Compare videos"}
            </span>
          </Button>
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter analytics by platform"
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
                onClick={() => {
                  setPlatformFilter(tab.id);
                  setPage(1);
                }}
                className={
                  active
                    ? "h-8 max-sm:h-9 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 max-sm:h-9 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          role="tablist"
          aria-label="Filter analytics by date range"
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
                onClick={() => {
                  setDateRange(tab.id);
                  setPage(1);
                }}
                className={
                  active
                    ? "h-8 max-sm:h-9 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                    : "h-8 max-sm:h-9 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {instagramInsightsLimited && hasInstagramJobs && (
        <div
          role="status"
          className="pill-info flex flex-wrap items-center justify-between gap-3 rounded-base px-4 py-3 text-xs font-bold shadow-shadow"
        >
          <div className="flex items-start gap-2.5">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Instagram likes and comments are synced. To fetch Instagram Reel views, reach, and
              saves, add <code className="font-mono">instagram_manage_insights</code> in Meta App
              Use Case, then reconnect Meta with the Insights scope option enabled.
            </span>
          </div>
          <Link
            href="/accounts"
            className="underline decoration-2 underline-offset-4 whitespace-nowrap hover:opacity-75"
          >
            Open Accounts
          </Link>
        </div>
      )}

      {/* 4 KPI Tiles with Sparklines & Delta Pills */}
      <section aria-label="Performance KPIs" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((card, idx) => (
          <div
            key={card.label}
            className={`neo-card neo-enter neo-delay-${idx + 1} p-5 flex flex-col justify-between gap-4`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-heading font-bold text-foreground">
                {card.label}
              </span>
              <span
                title={
                  card.delta.neutral
                    ? "Latest recorded snapshot"
                    : "Change vs previous recorded sync day"
                }
                className={
                  card.delta.neutral
                    ? "pill-neutral inline-flex items-center gap-1 rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                    : card.delta.positive
                      ? "pill-success inline-flex items-center gap-1 rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                      : "pill-error inline-flex items-center gap-1 rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                }
              >
                {!card.delta.neutral &&
                  (card.delta.positive ? (
                    <TrendingUp className="size-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="size-3 shrink-0" aria-hidden="true" />
                  ))}
                <span className="tabular-num">{card.delta.label}</span>
              </span>
            </div>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="tabular-num font-heading text-4xl font-bold leading-none text-foreground">
                  {card.value}
                </div>
                <p className="leading-snug text-xs text-muted-foreground">{card.detail}</p>
              </div>
              <KpiSparkline
                values={card.spark}
                fillVar={card.sparkFill}
                label={`${card.label} sparkline`}
              />
            </div>
          </div>
        ))}
      </section>

      {/* Hero Row: Asymmetric 2/3 Views Trend + 1/3 Platform Share Donut */}
      <div className="grid gap-6 xl:grid-cols-3">
        <section className="neo-card neo-enter neo-delay-2 p-5 space-y-4 min-w-0 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground">
                Views trend
              </h2>
              <p className="text-xs text-muted-foreground">
                Stacked by platform (Asia/Jakarta)
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Views trend interval"
              className="inline-flex max-w-full flex-wrap rounded-base border-2 border-border bg-background p-0.5 gap-0.5"
            >
              {GRANULARITY_TABS.map((tab) => {
                const active = trendGranularity === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTrendGranularity(tab.id)}
                    className={
                      active
                        ? "h-7 max-sm:h-9 rounded-base border-2 border-border bg-main px-2.5 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                        : "h-7 max-sm:h-9 rounded-base border-2 border-transparent px-2.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                    }
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
          <ViewsTrendChart series={summary.dailySeries} granularity={trendGranularity} />
        </section>

        <section className="neo-card neo-enter neo-delay-3 p-5 flex flex-col gap-4 min-w-0">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Platform share
            </h2>
            <p className="text-xs text-muted-foreground">Share of synced views by channel</p>
          </div>
          <PlatformShareDonut
            byPlatform={summary.byPlatform}
            totalViews={summary.totals.views}
          />
        </section>
      </div>

      {/* Cross-Platform Video Leaderboard */}
      <section aria-label="Cross-platform video leaderboard" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Cross-platform video leaderboard
            </h2>
            <p className="tabular-num text-xs text-muted-foreground">
              {sortedLeaderboard.length}{" "}
              {sortedLeaderboard.length === 1 ? "video" : "videos"}
              {searchQuery.trim() ? ` matching "${searchQuery.trim()}"` : ""} (click any title for
              full details)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56 max-w-full">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter by title or slug…"
                aria-label="Filter leaderboard videos"
                className="h-9 pl-8 text-xs"
              />
            </div>

            <Select
              items={PAGE_SIZE_LABELS}
              value={String(pageSize)}
              onValueChange={(val) => {
                if (!val) return;
                setPageSize(Number(val));
                setPage(1);
              }}
            >
              <SelectTrigger
                aria-label="Rows per page"
                className="h-9 w-[112px] bg-secondary-background text-foreground text-xs font-bold"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10 / page</SelectItem>
                <SelectItem value="25">25 / page</SelectItem>
                <SelectItem value="50">50 / page</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="neo-card overflow-x-auto">
          {pagedLeaderboard.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm font-bold text-foreground">
                {searchQuery.trim()
                  ? "No videos match your search"
                  : "No published posts match this filter"}
              </p>
              <p className="text-xs text-muted-foreground">
                {searchQuery.trim()
                  ? "Clear the search box to see all published videos."
                  : "Publish videos via Batch Compose, then click Sync metrics to track cross-platform performance."}
              </p>
            </div>
          ) : (
            <Table className="border-0">
              <TableHeader>
                <TableRow className="table-head-wash">
                  <TableHead className="w-8 px-2 text-center font-heading font-bold text-foreground">
                    <span className="sr-only">Compare</span>
                  </TableHead>
                  <TableHead className="w-8 px-2 text-center font-heading font-bold text-foreground">
                    #
                  </TableHead>
                  <TableHead className="px-2.5 font-heading font-bold text-foreground">
                    Video
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "firstPublishedAtIso"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="px-2 font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("firstPublishedAtIso")}
                      className="inline-flex min-h-8 cursor-pointer items-center gap-1 font-heading font-bold text-foreground hover:opacity-80"
                    >
                      <span>Published</span>
                      {renderSortIcon("firstPublishedAtIso")}
                    </button>
                  </TableHead>
                  {visiblePlatformColumns.map((platform) => (
                    <TableHead
                      key={platform}
                      title={`${PLATFORM_LABELS[platform]} views`}
                      className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                    >
                      {platform === "YOUTUBE"
                        ? "YT"
                        : platform === "FACEBOOK"
                          ? "FB"
                          : platform === "INSTAGRAM"
                            ? "IG"
                            : "TT"}
                    </TableHead>
                  ))}
                  <TableHead
                    aria-sort={
                      sortBy === "totalViews"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("totalViews")}
                      className="inline-flex min-h-8 cursor-pointer items-center justify-end gap-1 font-heading font-bold text-foreground hover:opacity-80"
                    >
                      <span>Total</span>
                      {renderSortIcon("totalViews")}
                    </button>
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "viewsPerDay"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("viewsPerDay")}
                      className="inline-flex min-h-8 cursor-pointer items-center justify-end gap-1 font-heading font-bold text-foreground hover:opacity-80"
                    >
                      <span>/day</span>
                      {renderSortIcon("viewsPerDay")}
                    </button>
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "totalLikes"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("totalLikes")}
                      className="inline-flex min-h-8 cursor-pointer items-center justify-end gap-1 font-heading font-bold text-foreground hover:opacity-80"
                    >
                      <span>Likes</span>
                      {renderSortIcon("totalLikes")}
                    </button>
                  </TableHead>
                  <TableHead
                    title="Comments"
                    className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    Cmts
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "engagementRate"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="px-2 text-right font-heading font-bold text-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("engagementRate")}
                      className="inline-flex min-h-8 cursor-pointer items-center justify-end gap-1 font-heading font-bold text-foreground hover:opacity-80"
                    >
                      <span>Eng.</span>
                      {renderSortIcon("engagementRate")}
                    </button>
                  </TableHead>
                  <TableHead className="w-10 px-2 text-right font-heading font-bold text-foreground">
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedLeaderboard.map((row, idx) => (
                  <TableRow key={row.videoId} className="row-interactive bg-secondary-background">
                    <TableCell className="w-8 px-2 py-2.5 text-center">
                      <Checkbox
                        checked={selectedCompareIds.includes(row.videoId)}
                        onCheckedChange={() => toggleCompareSelect(row.videoId)}
                        aria-label={`Select ${row.videoTitle} for comparison`}
                      />
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-center font-mono text-xs font-bold text-muted-foreground">
                      {pageStartIndex + idx + 1}
                    </TableCell>
                    <TableCell className="px-2.5 py-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Link
                          href={`/analytics/${row.videoId}`}
                          className="media-frame h-10 w-6 shrink-0 rounded-base border-2 border-border before:absolute before:-inset-y-0.5 before:-inset-x-2.5 before:content-['']"
                          aria-label={`View analytics details for ${row.videoTitle}`}
                        >
                          {row.thumbnail9x16Path ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`/api/media/stream/${row.thumbnail9x16Path}`}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center">
                              <Film className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            </div>
                          )}
                        </Link>
                        <div className="min-w-0">
                          <Link
                            href={`/analytics/${row.videoId}`}
                            title={row.videoTitle}
                            className="block truncate py-1.5 -my-1 text-sm font-bold text-foreground max-w-[185px] underline decoration-2 underline-offset-4 hover:opacity-75"
                          >
                            {row.videoTitle}
                          </Link>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            {row.videoLabel !== row.videoTitle && (
                              <span className="truncate font-mono max-w-[130px]">
                                {row.videoLabel}
                              </span>
                            )}
                            {row.durationMs != null && (
                              <span className="tabular-num shrink-0 font-mono font-bold text-foreground">
                                {formatDurationMs(row.durationMs)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-xs font-bold text-foreground whitespace-nowrap">
                      {formatPublishedDateWib(row.firstPublishedAtIso)}
                    </TableCell>
                    {visiblePlatformColumns.map((platform) => {
                      const val = row.platformViews[platform];
                      const url = row.platformUrls[platform];
                      return (
                        <TableCell
                          key={platform}
                          className="tabular-num px-2 py-2.5 text-right font-mono text-xs whitespace-nowrap"
                        >
                          {val === null ? (
                            <span className="text-muted-foreground">-</span>
                          ) : url ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-8 items-center justify-end gap-0.5 font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                            >
                              <span>{formatCompactNumber(val)}</span>
                              <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="font-bold text-foreground">
                              {formatCompactNumber(val)}
                            </span>
                          )}
                        </TableCell>
                      );
                    })}
                    <TableCell className="tabular-num px-2 py-2.5 text-right font-mono text-sm font-bold text-foreground whitespace-nowrap">
                      {formatCompactNumber(row.totalViews)}
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-right font-mono text-xs font-bold text-foreground whitespace-nowrap">
                      {formatViewsPerDay(row.viewsPerDay)}
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-right font-mono text-xs text-foreground whitespace-nowrap">
                      {formatCompactNumber(row.totalLikes)}
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-right font-mono text-xs text-foreground whitespace-nowrap">
                      {formatCompactNumber(row.totalComments)}
                    </TableCell>
                    <TableCell className="tabular-num px-2 py-2.5 text-right font-mono text-xs font-bold text-foreground whitespace-nowrap">
                      {row.engagementRate.toFixed(1)}%
                    </TableCell>
                    <TableCell className="px-2 py-2.5 text-right">
                      <Button
                        size="icon-xs"
                        variant="neutral"
                        nativeButton={false}
                        render={<Link href={`/analytics/${row.videoId}`} />}
                        aria-label={`View full details for ${row.videoTitle}`}
                        title="View full video details"
                      >
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        {sortedLeaderboard.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="tabular-num text-muted-foreground">
              Showing{" "}
              <strong className="font-mono text-foreground">
                {pageStartIndex + 1}-{Math.min(pageStartIndex + pageSize, sortedLeaderboard.length)}
              </strong>{" "}
              of{" "}
              <strong className="font-mono text-foreground">{sortedLeaderboard.length}</strong>{" "}
              videos
            </span>

            <nav aria-label="Leaderboard pagination" className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="neutral"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="cursor-pointer font-bold"
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
                <span>Previous</span>
              </Button>

              {buildPaginationItems(safePage, totalPages).map((item, idx) =>
                item === "ellipsis" ? (
                  <span
                    key={`ellipsis-${idx}`}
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
                    variant={item === safePage ? "default" : "neutral"}
                    aria-current={item === safePage ? "page" : undefined}
                    onClick={() => setPage(item)}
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
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="cursor-pointer font-bold"
              >
                <span>Next</span>
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Button>
            </nav>
          </div>
        )}
      </section>

      {/* Top Performing Individual Posts */}
      {summary.topJobs.length > 0 && (
        <section aria-label="Top performing posts" className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight text-foreground">
            Top performing posts
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {summary.topJobs.slice(0, 4).map((post, idx) => (
              <div
                key={post.jobId}
                className={`neo-card neo-enter neo-delay-${Math.min(idx + 1, 4)} p-4 flex min-w-0 flex-col justify-between gap-3`}
              >
                <div className="flex items-center justify-between gap-2">
                  <PlatformBadge platform={post.platform} />
                  {post.publishedUrl && (
                    <a
                      href={post.publishedUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${post.videoTitle} on ${PLATFORM_LABELS[post.platform]}`}
                      className="inline-flex min-h-8 items-center gap-1 text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                    >
                      <span>Open</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                <div className="min-w-0 space-y-0.5">
                  <Link
                    href={`/analytics/${post.videoId}`}
                    className="block truncate py-1.5 -my-1 text-sm font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                  >
                    {post.videoTitle}
                  </Link>
                  {post.videoLabel !== post.videoTitle && (
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {post.videoLabel}
                    </div>
                  )}
                </div>

                <div className="tabular-num grid grid-cols-3 gap-2 border-t-2 border-border pt-2.5 text-xs">
                  <div>
                    <div className="text-muted-foreground">Views</div>
                    <div className="font-mono font-bold text-foreground">
                      {formatCompactNumber(post.views)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Likes</div>
                    <div className="font-mono font-bold text-foreground">
                      {formatCompactNumber(post.likes)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Eng.</div>
                    <div className="font-mono font-bold text-foreground">
                      {post.engagementRate.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
