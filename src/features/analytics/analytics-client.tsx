"use client";

import { useMemo, useState } from "react";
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
  Eye,
  Film,
  GitCompareArrows,
  Heart,
  Info,
  MessageSquare,
  RefreshCw,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  XAxis,
  YAxis,
} from "recharts";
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
  buildVideoComparisonDataset,
  type CompareMetricKey,
  type DailySeriesPoint,
  groupDailySeriesByGranularity,
  type PlatformAggregate,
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

const COMPARE_METRIC_TABS: Array<{ id: CompareMetricKey; label: string }> = [
  { id: "views", label: "Views" },
  { id: "likes", label: "Likes" },
  { id: "comments", label: "Comments" },
  { id: "engagementRate", label: "Eng. %" },
];

function formatCompareValue(value: number, metric: CompareMetricKey): string {
  if (metric === "engagementRate") return `${value.toFixed(1)}%`;
  return formatCompactNumber(value);
}

const PLATFORM_BAR_COLORS: Record<AnalyticsPlatform, string> = {
  YOUTUBE: "var(--brand-yt-bg)",
  FACEBOOK: "var(--brand-fb-bg)",
  INSTAGRAM: "var(--brand-ig-bg)",
};

const PLATFORM_LABELS: Record<AnalyticsPlatform, string> = {
  YOUTUBE: "YouTube",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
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

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return new Intl.NumberFormat("en-US").format(value);
}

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
} satisfies ChartConfig;

function PlatformComparisonChart({
  byPlatform,
}: {
  byPlatform: Record<AnalyticsPlatform, PlatformAggregate>;
}) {
  const rows = ANALYTICS_PLATFORMS.map((platform) => ({
    platform,
    label: PLATFORM_LABELS[platform],
    fill: PLATFORM_BAR_COLORS[platform],
    ...byPlatform[platform],
  }));

  return (
    <div className="space-y-4">
      <ChartContainer config={platformChartConfig} className="h-[220px] w-full aspect-auto">
        <BarChart
          accessibilityLayer
          data={rows}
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
            allowDecimals={false}
            tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
            tickFormatter={(v) => formatCompactNumber(Number(v ?? 0))}
          />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", fillOpacity: 0.35 }}
            content={<ChartTooltipContent nameKey="platform" />}
          />
          <Bar dataKey="views" radius={4} maxBarSize={68}>
            {rows.map((row) => (
              <Cell
                key={row.platform}
                fill={row.views > 0 ? row.fill : "var(--muted)"}
              />
            ))}
            <LabelList
              dataKey="views"
              position="top"
              offset={8}
              fontSize={13}
              fontWeight={700}
              fill="var(--foreground)"
              className="tabular-num fill-foreground font-mono font-bold"
              formatter={(v: unknown) => formatCompactNumber(Number(v ?? 0))}
            />
          </Bar>
        </BarChart>
      </ChartContainer>

      <div className="divide-y-2 divide-border border-t-2 border-border pt-2">
        {rows.map((row) => (
          <div
            key={row.platform}
            className="flex items-center justify-between gap-3 py-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <PlatformBadge platform={row.platform} />
              <span className="tabular-num text-muted-foreground">
                {row.posts} {row.posts === 1 ? "post" : "posts"}
              </span>
            </div>
            <div className="tabular-num flex items-center gap-4 text-foreground">
              <span>
                <span className="font-mono font-bold">{formatCompactNumber(row.views)}</span>{" "}
                <span className="text-muted-foreground">views</span>
              </span>
              <span>
                <span className="font-mono font-bold">{formatCompactNumber(row.likes)}</span>{" "}
                <span className="text-muted-foreground">likes</span>
              </span>
              <span className="font-mono font-bold">{row.engagementRate.toFixed(1)}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ViewsTrendChart({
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
          Facebook, and Instagram.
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
      <ChartContainer config={dailyStackedChartConfig} className="h-[240px] w-full aspect-auto">
        <AreaChart
          accessibilityLayer
          data={chartData}
          margin={{
            top: 12,
            left: 12,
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
            width={44}
            allowDecimals={false}
            tick={{ fill: "var(--foreground)", fontSize: 12, fontWeight: 700 }}
            tickFormatter={(v) => formatCompactNumber(Number(v ?? 0))}
          />
          <ChartTooltip
            cursor={false}
            content={<ChartTooltipContent indicator="dot" />}
          />
          <Area
            dataKey="INSTAGRAM"
            type="natural"
            fill="var(--color-INSTAGRAM)"
            stroke="var(--color-INSTAGRAM)"
            activeDot={{
              fill: "var(--chart-active-dot)",
            }}
            stackId="a"
          />
          <Area
            dataKey="FACEBOOK"
            type="natural"
            fill="var(--color-FACEBOOK)"
            stroke="var(--color-FACEBOOK)"
            activeDot={{
              fill: "var(--chart-active-dot)",
            }}
            stackId="a"
          />
          <Area
            dataKey="YOUTUBE"
            type="natural"
            fill="var(--color-YOUTUBE)"
            stroke="var(--color-YOUTUBE)"
            activeDot={{
              fill: "var(--chart-active-dot)",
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
          <TrendingUp className="size-3.5 shrink-0" aria-hidden="true" />
        </div>
        <span className="tabular-num text-muted-foreground">
          {grouped.length === 1
            ? `${latestPoint.label} (updates every ${periodNoun})`
            : `${grouped[0].label} - ${latestPoint.label}`}
        </span>
      </div>
    </div>
  );
}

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
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [compareMetric, setCompareMetric] = useState<CompareMetricKey>("views");
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(initialLastSyncedAt);
  const [instagramInsightsLimited, setInstagramInsightsLimited] =
    useState<boolean>(initialIgLimited);

  const filteredJobs = useMemo(() => {
    const cutoffKey = getCutoffDateKey(dateRange);
    return initialJobs
      .filter((job) => platformFilter === "ALL" || job.platform === platformFilter)
      .map((job) => ({
        ...job,
        snapshots: cutoffKey
          ? job.snapshots.filter((snap) => snap.dateKey >= cutoffKey)
          : job.snapshots,
      }));
  }, [initialJobs, platformFilter, dateRange]);

  const summary = useMemo(
    () => aggregateAnalyticsDashboard(filteredJobs),
    [filteredJobs]
  );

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

  const comparisonDataset = useMemo(
    () => buildVideoComparisonDataset(summary.videoLeaderboard, selectedCompareIds, compareMetric, 4),
    [summary.videoLeaderboard, selectedCompareIds, compareMetric]
  );

  function toggleCompareVideo(videoId: string) {
    setSelectedCompareIds((prev) => {
      if (prev.includes(videoId)) {
        return prev.filter((id) => id !== videoId);
      }
      if (prev.length >= 4) {
        toast.info("Select up to 4 videos at a time to compare.");
        return prev;
      }
      return [...prev, videoId];
    });
  }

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
      toast.success(
        `Synced metrics for ${data.syncedJobs ?? 0} published posts${
          data.failedJobs ? ` (${data.failedJobs} skipped)` : ""
        }.`
      );
      router.refresh();
    } finally {
      setSyncing(false);
    }
  }

  const kpiCards = [
    {
      label: "Total views",
      value: formatCompactNumber(summary.totals.views),
      detail: `${summary.totals.posts} published ${summary.totals.posts === 1 ? "post" : "posts"}`,
      icon: Eye,
    },
    {
      label: "Total likes",
      value: formatCompactNumber(summary.totals.likes),
      detail:
        summary.totals.saves + summary.totals.shares > 0
          ? `${formatCompactNumber(summary.totals.saves)} saves, ${formatCompactNumber(summary.totals.shares)} shares`
          : "Across active filter",
      icon: Heart,
    },
    {
      label: "Total comments",
      value: formatCompactNumber(summary.totals.comments),
      detail: "Audience replies",
      icon: MessageSquare,
    },
    {
      label: "Engagement rate",
      value: `${summary.totals.engagementRate.toFixed(1)}%`,
      detail: "Interactions per view",
      icon: TrendingUp,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Analytics
          </h1>
          <p className="text-sm text-muted-foreground">
            Compare views, likes, comments, and engagement across YouTube Shorts, Facebook Reels,
            and Instagram Reels.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {lastSyncedAt && (
            <span className="tabular-num text-xs text-muted-foreground">
              Synced {formatJakartaDateTime(lastSyncedAt)}
            </span>
          )}
          <Button
            type="button"
            variant="default"
            onClick={handleSyncMetrics}
            disabled={syncing}
            className="cursor-pointer font-bold"
          >
            <RefreshCw
              className={`size-4 ${syncing ? "motion-safe:animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{syncing ? "Syncing metrics…" : "Sync metrics"}</span>
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter analytics by platform"
          className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
        >
          {PLATFORM_TABS.map((tab) => {
            const active = platformFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPlatformFilter(tab.id)}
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

      {/* 4 KPI Tiles */}
      <section aria-label="Performance KPIs" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((card) => (
          <div key={card.label} className="neo-card p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-heading font-bold text-foreground">
                {card.label}
              </span>
              <card.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="tabular-num font-heading text-4xl font-bold text-foreground">
                {card.value}
              </div>
              <p className="text-xs text-muted-foreground">{card.detail}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Charts Grid */}
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="neo-card p-5 space-y-4 min-w-0">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Platform comparison
            </h2>
            <span className="text-xs text-muted-foreground">Latest synced views</span>
          </div>
          <PlatformComparisonChart byPlatform={summary.byPlatform} />
        </section>

        <section className="neo-card p-5 space-y-4 min-w-0">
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
              className="inline-flex max-w-full overflow-x-auto rounded-base border-2 border-border bg-background p-0.5 gap-0.5"
            >
              {GRANULARITY_TABS.map((tab) => {
                const active = trendGranularity === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTrendGranularity(tab.id);
                      if (tab.id === "weekly" && dateRange === "7d") {
                        setDateRange("30d");
                      } else if (tab.id === "monthly" && dateRange !== "ALL") {
                        setDateRange("ALL");
                      }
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
          </div>
          <ViewsTrendChart series={summary.dailySeries} granularity={trendGranularity} />
        </section>
      </div>

      {/* Multi-Video Side-by-Side Comparison Panel (2-4 selected videos) */}
      {comparisonDataset.length >= 2 && (
        <section
          aria-label="Compare selected videos across platforms"
          className="neo-card p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <GitCompareArrows className="size-4 shrink-0 text-foreground" aria-hidden="true" />
                <h2 className="text-lg font-bold tracking-tight text-foreground">
                  Video comparison ({comparisonDataset.length})
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Side-by-side platform breakdown across selected videos.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="tablist"
                aria-label="Select comparison metric"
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

              <Button
                type="button"
                size="xs"
                variant="neutral"
                onClick={() => setSelectedCompareIds([])}
                className="cursor-pointer font-bold"
              >
                <X className="size-3.5" aria-hidden="true" />
                <span>Clear</span>
              </Button>
            </div>
          </div>

          <ChartContainer config={dailyStackedChartConfig} className="h-[260px] w-full aspect-auto">
            <BarChart
              accessibilityLayer
              data={comparisonDataset}
              margin={{ top: 16, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="shortTitle"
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
                tickFormatter={(v) => formatCompareValue(Number(v ?? 0), compareMetric)}
              />
              <ChartTooltip
                cursor={{ fill: "var(--muted)", fillOpacity: 0.35 }}
                content={<ChartTooltipContent indicator="dot" />}
              />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar dataKey="YOUTUBE" fill="var(--color-YOUTUBE)" radius={4} maxBarSize={36} />
              <Bar dataKey="FACEBOOK" fill="var(--color-FACEBOOK)" radius={4} maxBarSize={36} />
              <Bar dataKey="INSTAGRAM" fill="var(--color-INSTAGRAM)" radius={4} maxBarSize={36} />
            </BarChart>
          </ChartContainer>

          <div className="grid gap-3 border-t-2 border-border pt-3 sm:grid-cols-2 xl:grid-cols-4">
            {comparisonDataset.map((item) => (
              <div
                key={item.videoId}
                className="rounded-base border-2 border-border bg-background p-3 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={`/analytics/${item.videoId}`}
                    className="truncate font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                  >
                    {item.videoTitle}
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleCompareVideo(item.videoId)}
                    aria-label={`Remove ${item.videoTitle} from comparison`}
                    className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <div className="text-[11px] text-muted-foreground">YT</div>
                    <div className="tabular-num font-mono font-bold text-foreground">
                      {formatCompareValue(item.YOUTUBE, compareMetric)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">FB</div>
                    <div className="tabular-num font-mono font-bold text-foreground">
                      {formatCompareValue(item.FACEBOOK, compareMetric)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">IG</div>
                    <div className="tabular-num font-mono font-bold text-foreground">
                      {formatCompareValue(item.INSTAGRAM, compareMetric)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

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
              {searchQuery.trim() ? ` matching "${searchQuery.trim()}"` : ""}
              {selectedCompareIds.length === 1
                ? " (check 1 more video to compare side by side)"
                : selectedCompareIds.length >= 2
                  ? ` (${selectedCompareIds.length}/4 selected for comparison)`
                  : " (check 2-4 videos to compare or click any title for full details)"}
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
                  : "Publish reels via Batch Compose, then click Sync metrics to track cross-platform performance."}
              </p>
            </div>
          ) : (
            <Table className="border-0">
              <TableHeader>
                <TableRow className="bg-main text-main-foreground hover:bg-main">
                  <TableHead className="w-10 text-center font-heading font-bold text-main-foreground">
                    <span className="sr-only">Compare</span>
                  </TableHead>
                  <TableHead className="w-10 text-center font-heading font-bold text-main-foreground">
                    #
                  </TableHead>
                  <TableHead className="font-heading font-bold text-main-foreground">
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
                    className="font-heading font-bold text-main-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("firstPublishedAtIso")}
                      className="inline-flex cursor-pointer items-center gap-1 font-heading font-bold text-main-foreground hover:opacity-80"
                    >
                      <span>Published</span>
                      {renderSortIcon("firstPublishedAtIso")}
                    </button>
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-main-foreground">
                    YouTube
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-main-foreground">
                    Facebook
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-main-foreground">
                    Instagram
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "totalViews"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="text-right font-heading font-bold text-main-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("totalViews")}
                      className="inline-flex cursor-pointer items-center justify-end gap-1 font-heading font-bold text-main-foreground hover:opacity-80"
                    >
                      <span>Total views</span>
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
                    className="text-right font-heading font-bold text-main-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("viewsPerDay")}
                      className="inline-flex cursor-pointer items-center justify-end gap-1 font-heading font-bold text-main-foreground hover:opacity-80"
                    >
                      <span>Views/day</span>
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
                    className="text-right font-heading font-bold text-main-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("totalLikes")}
                      className="inline-flex cursor-pointer items-center justify-end gap-1 font-heading font-bold text-main-foreground hover:opacity-80"
                    >
                      <span>Likes</span>
                      {renderSortIcon("totalLikes")}
                    </button>
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-main-foreground">
                    Comments
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sortBy === "engagementRate"
                        ? sortDir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                    className="text-right font-heading font-bold text-main-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("engagementRate")}
                      className="inline-flex cursor-pointer items-center justify-end gap-1 font-heading font-bold text-main-foreground hover:opacity-80"
                    >
                      <span>Eng.</span>
                      {renderSortIcon("engagementRate")}
                    </button>
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-main-foreground">
                    Details
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedLeaderboard.map((row, idx) => {
                  const isCompared = selectedCompareIds.includes(row.videoId);
                  return (
                  <TableRow key={row.videoId} className="row-interactive bg-secondary-background">
                    <TableCell className="py-3 text-center">
                      <Checkbox
                        checked={isCompared}
                        onCheckedChange={() => toggleCompareVideo(row.videoId)}
                        aria-label={`Compare ${row.videoTitle}`}
                      />
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-center font-mono text-xs font-bold text-muted-foreground">
                      {pageStartIndex + idx + 1}
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Link
                          href={`/analytics/${row.videoId}`}
                          className="media-frame h-11 w-7 shrink-0 rounded-base border-2 border-border"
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
                            className="block truncate text-sm font-bold text-foreground max-w-[230px] underline decoration-2 underline-offset-4 hover:opacity-75"
                          >
                            {row.videoTitle}
                          </Link>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="truncate font-mono max-w-[165px]">
                              {row.videoLabel}
                            </span>
                            {row.durationMs != null && (
                              <span className="tabular-num shrink-0 font-mono font-bold text-foreground">
                                {formatDurationMs(row.durationMs)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-xs font-bold text-foreground whitespace-nowrap">
                      {formatPublishedDateWib(row.firstPublishedAtIso)}
                    </TableCell>
                    {ANALYTICS_PLATFORMS.map((platform) => {
                      const val = row.platformViews[platform];
                      const url = row.platformUrls[platform];
                      return (
                        <TableCell
                          key={platform}
                          className="tabular-num py-3 text-right font-mono text-xs"
                        >
                          {val === null ? (
                            <span className="text-muted-foreground">-</span>
                          ) : url ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center justify-end gap-1 font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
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
                    <TableCell className="tabular-num py-3 text-right font-mono text-sm font-bold text-foreground">
                      {formatCompactNumber(row.totalViews)}
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-right font-mono text-xs font-bold text-foreground">
                      {formatViewsPerDay(row.viewsPerDay)}
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-right font-mono text-xs text-foreground">
                      {formatCompactNumber(row.totalLikes)}
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-right font-mono text-xs text-foreground">
                      {formatCompactNumber(row.totalComments)}
                    </TableCell>
                    <TableCell className="tabular-num py-3 text-right font-mono text-xs font-bold text-foreground">
                      {row.engagementRate.toFixed(1)}%
                    </TableCell>
                    <TableCell className="py-3 text-right">
                      <Button
                        size="xs"
                        variant="neutral"
                        nativeButton={false}
                        render={<Link href={`/analytics/${row.videoId}`} />}
                        className="font-bold whitespace-nowrap"
                      >
                        <span>Details</span>
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  </TableRow>
                  );
                })}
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {summary.topJobs.slice(0, 4).map((post) => (
              <div
                key={post.jobId}
                className="neo-card p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <PlatformBadge platform={post.platform} />
                  {post.publishedUrl && (
                    <a
                      href={post.publishedUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${post.videoTitle} on ${PLATFORM_LABELS[post.platform]}`}
                      className="inline-flex items-center gap-1 text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                    >
                      <span>Open</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                <div className="min-w-0 space-y-0.5">
                  <Link
                    href={`/analytics/${post.videoId}`}
                    className="block truncate text-sm font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                  >
                    {post.videoTitle}
                  </Link>
                  <div className="truncate font-mono text-xs text-muted-foreground">
                    {post.videoLabel}
                  </div>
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
