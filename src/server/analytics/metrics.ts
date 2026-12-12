export type AnalyticsPlatform = "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "TIKTOK";

export const ANALYTICS_PLATFORMS: readonly AnalyticsPlatform[] = [
  "YOUTUBE",
  "FACEBOOK",
  "INSTAGRAM",
  "TIKTOK",
] as const;

export type MetricValues = {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  reach: number;
  // Extended metrics (YouTube Analytics API; null/absent on other platforms)
  impressions?: number | null;
  ctr?: number | null;
  avgViewDurationSec?: number | null;
  avgViewPercentage?: number | null;
  estimatedMinutesWatched?: number | null;
};

export type MetricSnapshotPoint = MetricValues & {
  dateKey: string;
};

export type AnalyticsJobInput = {
  jobId: string;
  videoId: string;
  videoLabel: string;
  videoTitle: string;
  thumbnail9x16Path: string | null;
  durationMs?: number | null;
  platform: AnalyticsPlatform;
  publishedUrl: string | null;
  publishedAtIso: string;
  snapshots: MetricSnapshotPoint[];
};

export type PlatformAggregate = MetricValues & {
  posts: number;
  engagementRate: number;
};

export type DailySeriesPoint = MetricValues & {
  dateKey: string;
  byPlatform: Record<AnalyticsPlatform, number>;
};

export type VideoPlatformMetricDetail = MetricValues & {
  engagementRate: number;
  publishedAtIso: string;
  publishedUrl: string | null;
};

export type VideoLeaderboardRow = {
  videoId: string;
  videoLabel: string;
  videoTitle: string;
  thumbnail9x16Path: string | null;
  durationMs: number | null;
  firstPublishedAtIso: string;
  totalViews: number;
  viewsPerDay: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
  totalReach: number;
  engagementRate: number;
  platformViews: Record<AnalyticsPlatform, number | null>;
  platformUrls: Record<AnalyticsPlatform, string | null>;
  platformMetrics: Record<AnalyticsPlatform, VideoPlatformMetricDetail | null>;
};

export type CompareMetricKey = "views" | "likes" | "comments" | "engagementRate";

export type VideoComparisonPoint = {
  videoId: string;
  shortTitle: string;
  videoTitle: string;
  videoLabel: string;
  YOUTUBE: number;
  FACEBOOK: number;
  INSTAGRAM: number;
  TIKTOK: number;
  publishedPlatforms: Record<AnalyticsPlatform, boolean>;
  total: number;
};

export type TopJobEntry = MetricValues & {
  jobId: string;
  videoId: string;
  videoLabel: string;
  videoTitle: string;
  thumbnail9x16Path: string | null;
  platform: AnalyticsPlatform;
  publishedUrl: string | null;
  publishedAtIso: string;
  engagementRate: number;
};

export type AnalyticsDashboardSummary = {
  totals: MetricValues & {
    posts: number;
    engagementRate: number;
  };
  byPlatform: Record<AnalyticsPlatform, PlatformAggregate>;
  dailySeries: DailySeriesPoint[];
  videoLeaderboard: VideoLeaderboardRow[];
  topJobs: TopJobEntry[];
};

function toSafeInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.round(parsed));
    }
  }
  return 0;
}

function emptyMetrics(): MetricValues {
  return {
    views: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    saves: 0,
    reach: 0,
  };
}

export function parseYouTubeVideoStatistics(
  statistics?: {
    viewCount?: string | number;
    likeCount?: string | number;
    commentCount?: string | number;
  } | null
): MetricValues {
  return {
    views: toSafeInt(statistics?.viewCount),
    likes: toSafeInt(statistics?.likeCount),
    comments: toSafeInt(statistics?.commentCount),
    shares: 0,
    saves: 0,
    reach: 0,
  };
}

function toSafeFloat(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export type YouTubeAnalyticsMetrics = {
  impressions: number | null;
  ctr: number | null;
  avgViewDurationSec: number | null;
  avgViewPercentage: number | null;
  estimatedMinutesWatched: number | null;
};

/**
 * Parses a YouTube Analytics API v2 reports response (dimensions=video)
 * into a per-video map of extended metrics keyed by video id.
 */
export function parseYouTubeAnalyticsReport(
  payload:
    | {
        columnHeaders?: Array<{ name?: string }>;
        rows?: unknown[][];
      }
    | null
    | undefined
): Map<string, YouTubeAnalyticsMetrics> {
  const result = new Map<string, YouTubeAnalyticsMetrics>();
  const headers = payload?.columnHeaders ?? [];
  const idx = (name: string) => headers.findIndex((h) => h?.name === name);
  const iVideo = idx("video");
  const iImpressions = idx("impressions");
  const iCtr = idx("clickThroughRate");
  const iAvgDur = idx("averageViewDuration");
  const iAvgPct = idx("averageViewPercentage");
  const iMinutes = idx("estimatedMinutesWatched");
  if (iVideo < 0) return result;
  for (const row of payload?.rows ?? []) {
    const videoId = row?.[iVideo];
    if (typeof videoId !== "string" || !videoId) continue;
    result.set(videoId, {
      impressions: iImpressions >= 0 ? toSafeInt(row[iImpressions]) : null,
      ctr: iCtr >= 0 ? toSafeFloat(row[iCtr]) : null,
      avgViewDurationSec: iAvgDur >= 0 ? toSafeFloat(row[iAvgDur]) : null,
      avgViewPercentage: iAvgPct >= 0 ? toSafeFloat(row[iAvgPct]) : null,
      estimatedMinutesWatched: iMinutes >= 0 ? toSafeFloat(row[iMinutes]) : null,
    });
  }
  return result;
}

export function parseTikTokVideoMetrics(
  video?: {
    view_count?: string | number;
    like_count?: string | number;
    comment_count?: string | number;
    share_count?: string | number;
  } | null
): MetricValues {
  return {
    views: toSafeInt(video?.view_count),
    likes: toSafeInt(video?.like_count),
    comments: toSafeInt(video?.comment_count),
    shares: toSafeInt(video?.share_count),
    saves: 0,
    reach: 0,
  };
}

export function extractTikTokVideoId(
  remotePostId?: string | null,
  publishedUrl?: string | null
): string | null {
  if (remotePostId && /^\d+$/.test(remotePostId.trim())) {
    return remotePostId.trim();
  }
  if (publishedUrl) {
    const match = publishedUrl.match(/\/video\/(\d+)/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

type MetaInsightsPayload = {
  data?: Array<{
    name?: string;
    values?: Array<{ value?: unknown }>;
    total_value?: { value?: unknown };
  }>;
};

function readMetaInsightMetric(
  insights: MetaInsightsPayload | null | undefined,
  names: string[]
): number {
  if (!insights?.data?.length) return 0;
  for (const name of names) {
    const entry = insights.data.find((d) => d.name === name);
    if (!entry) continue;
    const raw =
      entry.total_value?.value ??
      entry.values?.[entry.values.length - 1]?.value ??
      entry.values?.[0]?.value;
    const num = toSafeInt(raw);
    if (num > 0) return num;
  }
  return 0;
}

export function parseFacebookVideoMetrics(
  node?: {
    views?: number | string;
    likes?: { summary?: { total_count?: number } };
    comments?: { summary?: { total_count?: number } };
  } | null,
  insights?: MetaInsightsPayload | null
): MetricValues {
  const nodeViews = toSafeInt(node?.views);
  const insightViews = readMetaInsightMetric(insights, [
    "total_video_views",
    "post_video_views",
    "blue_reels_play_count",
    "plays",
  ]);
  const reach = readMetaInsightMetric(insights, [
    "post_reach",
    "post_impressions_unique",
    "total_video_impressions_unique",
  ]);

  return {
    views: Math.max(nodeViews, insightViews),
    likes: toSafeInt(node?.likes?.summary?.total_count),
    comments: toSafeInt(node?.comments?.summary?.total_count),
    shares: 0,
    saves: 0,
    reach,
  };
}

export function parseInstagramMediaMetrics(
  media?: {
    like_count?: number;
    comments_count?: number;
  } | null,
  insights?: MetaInsightsPayload | null
): MetricValues {
  const views = readMetaInsightMetric(insights, ["views", "plays"]);
  const reach = readMetaInsightMetric(insights, ["reach"]);
  const saves = readMetaInsightMetric(insights, ["saved"]);
  const shares = readMetaInsightMetric(insights, ["shares"]);

  return {
    views,
    likes: toSafeInt(media?.like_count),
    comments: toSafeInt(media?.comments_count),
    shares,
    saves,
    reach,
  };
}

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return new Intl.NumberFormat("en-US").format(value);
}

export function computeEngagementRate(
  metrics: Pick<MetricValues, "views" | "likes" | "comments" | "shares" | "saves">
): number {
  if (metrics.views <= 0) return 0;
  const interactions =
    metrics.likes + metrics.comments + metrics.shares + metrics.saves;
  return Math.round((interactions / metrics.views) * 1000) / 10;
}

export function toJakartaDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export type PaginationItem = number | "ellipsis";

export type TrendGranularity = "daily" | "weekly" | "monthly";

export type TrendSeriesPoint = DailySeriesPoint & {
  bucketKey: string;
  label: string;
};

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function parseDateKeyParts(dateKey: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function getMondayDateKey(dateKey: string): string {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) return dateKey;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatShortDayLabel(dateKey: string): string {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) return dateKey;
  return `${parts.day} ${SHORT_MONTHS[parts.month - 1]}`;
}

function formatMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return monthKey;
  return `${SHORT_MONTHS[monthIdx]} ${match[1]}`;
}

export function resolveTrendBucketKey(
  dateKey: string,
  granularity: TrendGranularity
): string {
  if (granularity === "daily") return dateKey;
  if (granularity === "weekly") return getMondayDateKey(dateKey);
  return dateKey.slice(0, 7);
}

/**
 * Rolls up cumulative daily metric snapshots into daily, weekly (Mon-Sun), or monthly buckets.
 * Because snapshots store cumulative lifetime totals per post, each bucket keeps the latest
 * snapshot recorded inside that period rather than summing across days.
 */
export function groupDailySeriesByGranularity(
  dailySeries: DailySeriesPoint[],
  granularity: TrendGranularity
): TrendSeriesPoint[] {
  const sorted = [...dailySeries].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  if (granularity === "daily") {
    return sorted.map((point) => ({
      ...point,
      bucketKey: point.dateKey,
      label: formatShortDayLabel(point.dateKey),
    }));
  }

  const buckets = new Map<string, TrendSeriesPoint>();
  for (const point of sorted) {
    if (granularity === "weekly") {
      const mondayKey = getMondayDateKey(point.dateKey);
      buckets.set(mondayKey, {
        ...point,
        bucketKey: mondayKey,
        label: `Wk ${formatShortDayLabel(mondayKey)}`,
      });
    } else {
      const monthKey = point.dateKey.slice(0, 7);
      buckets.set(monthKey, {
        ...point,
        bucketKey: monthKey,
        label: formatMonthLabel(monthKey),
      });
    }
  }

  return Array.from(buckets.values()).sort((a, b) =>
    a.bucketKey.localeCompare(b.bucketKey)
  );
}

export function buildPaginationItems(
  currentPage: number,
  totalPages: number
): PaginationItem[] {
  if (totalPages <= 1) return [1];
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const current = Math.max(1, Math.min(currentPage, totalPages));
  if (current <= 2) {
    return [1, 2, "ellipsis", totalPages - 1, totalPages];
  }
  if (current >= totalPages - 1) {
    return [1, 2, "ellipsis", totalPages - 1, totalPages];
  }
  return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", totalPages];
}

export function buildVideoComparisonDataset(
  rows: VideoLeaderboardRow[],
  selectedVideoIds: string[],
  metric: CompareMetricKey,
  maxItems = 4
): VideoComparisonPoint[] {
  const rowById = new Map(rows.map((r) => [r.videoId, r]));
  const points: VideoComparisonPoint[] = [];

  for (const id of selectedVideoIds.slice(0, maxItems)) {
    const row = rowById.get(id);
    if (!row) continue;

    const pick = (platform: AnalyticsPlatform): number => {
      const m = row.platformMetrics[platform];
      if (!m) return 0;
      if (metric === "engagementRate") return m.engagementRate;
      return m[metric];
    };

    const yt = pick("YOUTUBE");
    const fb = pick("FACEBOOK");
    const ig = pick("INSTAGRAM");
    const tt = pick("TIKTOK");
    const shortTitle =
      row.videoTitle.length > 22
        ? `${row.videoTitle.slice(0, 21).trimEnd()}…`
        : row.videoTitle;

    points.push({
      videoId: row.videoId,
      shortTitle,
      videoTitle: row.videoTitle,
      videoLabel: row.videoLabel,
      YOUTUBE: yt,
      FACEBOOK: fb,
      INSTAGRAM: ig,
      TIKTOK: tt,
      publishedPlatforms: {
        YOUTUBE: row.platformMetrics.YOUTUBE !== null,
        FACEBOOK: row.platformMetrics.FACEBOOK !== null,
        INSTAGRAM: row.platformMetrics.INSTAGRAM !== null,
        TIKTOK: row.platformMetrics.TIKTOK !== null,
      },
      total:
        metric === "engagementRate"
          ? row.engagementRate
          : yt + fb + ig + tt,
    });
  }

  return points;
}

export function sliceAnalyticsJobsForDateRange(
  jobs: AnalyticsJobInput[],
  cutoffDateKey: string | null
): AnalyticsJobInput[] {
  if (!cutoffDateKey) return jobs;
  return jobs.map((job) => {
    const sorted = [...job.snapshots].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    let baseline: MetricSnapshotPoint | null = null;
    const inRange: MetricSnapshotPoint[] = [];
    for (const snap of sorted) {
      if (snap.dateKey < cutoffDateKey) {
        baseline = snap;
      } else {
        inRange.push(snap);
      }
    }
    if (inRange.length === 0) {
      return { ...job, snapshots: [] };
    }
    if (!baseline) {
      return { ...job, snapshots: inRange };
    }
    return {
      ...job,
      snapshots: inRange.map((snap) => ({
        dateKey: snap.dateKey,
        views: Math.max(0, snap.views - baseline.views),
        likes: Math.max(0, snap.likes - baseline.likes),
        comments: Math.max(0, snap.comments - baseline.comments),
        shares: Math.max(0, snap.shares - baseline.shares),
        saves: Math.max(0, snap.saves - baseline.saves),
        reach: Math.max(0, snap.reach - baseline.reach),
        // Rates are lifetime ratios, not cumulative counts: keep the snapshot's own values.
        impressions:
          snap.impressions != null && baseline.impressions != null
            ? Math.max(0, snap.impressions - baseline.impressions)
            : (snap.impressions ?? null),
        ctr: snap.ctr ?? null,
        avgViewDurationSec: snap.avgViewDurationSec ?? null,
        avgViewPercentage: snap.avgViewPercentage ?? null,
        estimatedMinutesWatched:
          snap.estimatedMinutesWatched != null && baseline.estimatedMinutesWatched != null
            ? Math.max(0, snap.estimatedMinutesWatched - baseline.estimatedMinutesWatched)
            : (snap.estimatedMinutesWatched ?? null),
      })),
    };
  });
}

export function computeViewsPerDay(
  totalViews: number,
  firstPublishedAtIso: string,
  nowMs = Date.now(),
  maxWindowDays?: number | null
): number {
  if (totalViews <= 0) return 0;
  const publishedMs = Date.parse(firstPublishedAtIso);
  if (!Number.isFinite(publishedMs)) return totalViews;
  const rawAgeDays = Math.max(1, (nowMs - publishedMs) / (24 * 60 * 60 * 1000));
  const ageDays =
    maxWindowDays && maxWindowDays > 0 ? Math.min(rawAgeDays, maxWindowDays) : rawAgeDays;
  return Math.round((totalViews / ageDays) * 10) / 10;
}

/**
 * Weekly velocity classification. HIT additionally requires an absolute
 * weekly delta so dormant-catalog noise (median velocity can be ~0.3/day)
 * is never labeled a hit.
 */
export function classifyVelocity(
  viewsPerDay: number,
  deltaViews: number,
  medianVelocity: number
): string {
  if (medianVelocity <= 0) return "-";
  if (viewsPerDay >= 2 * medianVelocity && deltaViews >= 20) return "HIT";
  if (viewsPerDay <= 0.5 * medianVelocity) return "MISS";
  return "FLAT";
}

export function aggregateAnalyticsDashboard(
  jobs: AnalyticsJobInput[],
  nowMs = Date.now(),
  options?: { windowDays?: number | null }
): AnalyticsDashboardSummary {
  const byPlatform: Record<AnalyticsPlatform, PlatformAggregate> = {
    YOUTUBE: { ...emptyMetrics(), posts: 0, engagementRate: 0 },
    FACEBOOK: { ...emptyMetrics(), posts: 0, engagementRate: 0 },
    INSTAGRAM: { ...emptyMetrics(), posts: 0, engagementRate: 0 },
    TIKTOK: { ...emptyMetrics(), posts: 0, engagementRate: 0 },
  };

  const totalsBase = emptyMetrics();
  const allDateKeys = new Set<string>();
  const normalizedJobs: Array<{
    job: AnalyticsJobInput;
    sortedSnapshots: MetricSnapshotPoint[];
    latest: MetricValues;
  }> = [];

  for (const job of jobs) {
    const sortedSnapshots = [...job.snapshots].sort((a, b) =>
      a.dateKey.localeCompare(b.dateKey)
    );
    for (const snap of sortedSnapshots) {
      allDateKeys.add(snap.dateKey);
    }
    const latest: MetricValues =
      sortedSnapshots.length > 0
        ? (() => {
            const last = sortedSnapshots[sortedSnapshots.length - 1];
            return {
              views: last.views,
              likes: last.likes,
              comments: last.comments,
              shares: last.shares,
              saves: last.saves,
              reach: last.reach,
              impressions: last.impressions ?? null,
              ctr: last.ctr ?? null,
              avgViewDurationSec: last.avgViewDurationSec ?? null,
              avgViewPercentage: last.avgViewPercentage ?? null,
              estimatedMinutesWatched: last.estimatedMinutesWatched ?? null,
            };
          })()
        : emptyMetrics();

    normalizedJobs.push({ job, sortedSnapshots, latest });

    const pAgg = byPlatform[job.platform];
    pAgg.posts += 1;
    pAgg.views += latest.views;
    pAgg.likes += latest.likes;
    pAgg.comments += latest.comments;
    pAgg.shares += latest.shares;
    pAgg.saves += latest.saves;
    pAgg.reach += latest.reach;
    if (latest.impressions != null) {
      pAgg.impressions = (pAgg.impressions ?? 0) + latest.impressions;
    }

    totalsBase.views += latest.views;
    totalsBase.likes += latest.likes;
    totalsBase.comments += latest.comments;
    totalsBase.shares += latest.shares;
    totalsBase.saves += latest.saves;
    totalsBase.reach += latest.reach;
    if (latest.impressions != null) {
      totalsBase.impressions = (totalsBase.impressions ?? 0) + latest.impressions;
    }
  }

  for (const platform of ANALYTICS_PLATFORMS) {
    byPlatform[platform].engagementRate = computeEngagementRate(byPlatform[platform]);
  }

  // Daily cumulative series (carry forward each job's latest snapshot on or before dateKey)
  const sortedDates = Array.from(allDateKeys).sort((a, b) => a.localeCompare(b));
  const dailySeries: DailySeriesPoint[] = sortedDates.map((dateKey) => {
    const point: DailySeriesPoint = {
      dateKey,
      ...emptyMetrics(),
      byPlatform: { YOUTUBE: 0, FACEBOOK: 0, INSTAGRAM: 0, TIKTOK: 0 },
    };

    for (const { job, sortedSnapshots } of normalizedJobs) {
      let active: MetricSnapshotPoint | null = null;
      for (const snap of sortedSnapshots) {
        if (snap.dateKey <= dateKey) {
          active = snap;
        } else {
          break;
        }
      }
      if (!active) continue;
      point.views += active.views;
      point.likes += active.likes;
      point.comments += active.comments;
      point.shares += active.shares;
      point.saves += active.saves;
      point.reach += active.reach;
      point.byPlatform[job.platform] += active.views;
    }

    return point;
  });

  // Cross-platform video leaderboard (one row per video)
  const videoMap = new Map<string, VideoLeaderboardRow>();
  for (const { job, latest } of normalizedJobs) {
    let row = videoMap.get(job.videoId);
    if (!row) {
      row = {
        videoId: job.videoId,
        videoLabel: job.videoLabel,
        videoTitle: job.videoTitle,
        thumbnail9x16Path: job.thumbnail9x16Path,
        durationMs: job.durationMs ?? null,
        firstPublishedAtIso: job.publishedAtIso,
        totalViews: 0,
        viewsPerDay: 0,
        totalLikes: 0,
        totalComments: 0,
        totalShares: 0,
        totalSaves: 0,
        totalReach: 0,
        engagementRate: 0,
        platformViews: { YOUTUBE: null, FACEBOOK: null, INSTAGRAM: null, TIKTOK: null },
        platformUrls: { YOUTUBE: null, FACEBOOK: null, INSTAGRAM: null, TIKTOK: null },
        platformMetrics: { YOUTUBE: null, FACEBOOK: null, INSTAGRAM: null, TIKTOK: null },
      };
      videoMap.set(job.videoId, row);
    } else {
      if (
        job.videoTitle &&
        job.videoTitle !== job.videoLabel &&
        row.videoTitle === row.videoLabel
      ) {
        row.videoTitle = job.videoTitle;
      }
      if (job.publishedAtIso < row.firstPublishedAtIso) {
        row.firstPublishedAtIso = job.publishedAtIso;
      }
      if (row.durationMs == null && job.durationMs != null) {
        row.durationMs = job.durationMs;
      }
    }

    row.totalViews += latest.views;
    row.totalLikes += latest.likes;
    row.totalComments += latest.comments;
    row.totalShares += latest.shares;
    row.totalSaves += latest.saves;
    row.totalReach += latest.reach;
    row.platformViews[job.platform] =
      (row.platformViews[job.platform] ?? 0) + latest.views;
    if (job.publishedUrl && !row.platformUrls[job.platform]) {
      row.platformUrls[job.platform] = job.publishedUrl;
    }

    const existingPm = row.platformMetrics[job.platform];
    if (!existingPm) {
      row.platformMetrics[job.platform] = {
        ...latest,
        engagementRate: computeEngagementRate(latest),
        publishedAtIso: job.publishedAtIso,
        publishedUrl: job.publishedUrl,
      };
    } else {
      const merged: MetricValues = {
        views: existingPm.views + latest.views,
        likes: existingPm.likes + latest.likes,
        comments: existingPm.comments + latest.comments,
        shares: existingPm.shares + latest.shares,
        saves: existingPm.saves + latest.saves,
        reach: existingPm.reach + latest.reach,
        impressions:
          existingPm.impressions != null || latest.impressions != null
            ? (existingPm.impressions ?? 0) + (latest.impressions ?? 0)
            : null,
        ctr: latest.ctr ?? existingPm.ctr ?? null,
        avgViewDurationSec: latest.avgViewDurationSec ?? existingPm.avgViewDurationSec ?? null,
        avgViewPercentage: latest.avgViewPercentage ?? existingPm.avgViewPercentage ?? null,
        estimatedMinutesWatched:
          existingPm.estimatedMinutesWatched != null || latest.estimatedMinutesWatched != null
            ? (existingPm.estimatedMinutesWatched ?? 0) + (latest.estimatedMinutesWatched ?? 0)
            : null,
      };
      row.platformMetrics[job.platform] = {
        ...merged,
        engagementRate: computeEngagementRate(merged),
        publishedAtIso:
          job.publishedAtIso < existingPm.publishedAtIso
            ? job.publishedAtIso
            : existingPm.publishedAtIso,
        publishedUrl: existingPm.publishedUrl ?? job.publishedUrl,
      };
    }
  }

  const videoLeaderboard = Array.from(videoMap.values())
    .map((row) => ({
      ...row,
      viewsPerDay: computeViewsPerDay(
        row.totalViews,
        row.firstPublishedAtIso,
        nowMs,
        options?.windowDays
      ),
      engagementRate: computeEngagementRate({
        views: row.totalViews,
        likes: row.totalLikes,
        comments: row.totalComments,
        shares: row.totalShares,
        saves: row.totalSaves,
      }),
    }))
    .sort((a, b) => b.totalViews - a.totalViews || b.totalLikes - a.totalLikes);

  const topJobs: TopJobEntry[] = normalizedJobs
    .map(({ job, latest }) => ({
      jobId: job.jobId,
      videoId: job.videoId,
      videoLabel: job.videoLabel,
      videoTitle: job.videoTitle,
      thumbnail9x16Path: job.thumbnail9x16Path,
      platform: job.platform,
      publishedUrl: job.publishedUrl,
      publishedAtIso: job.publishedAtIso,
      ...latest,
      engagementRate: computeEngagementRate(latest),
    }))
    .sort((a, b) => b.views - a.views || b.likes - a.likes);

  return {
    totals: {
      ...totalsBase,
      posts: jobs.length,
      engagementRate: computeEngagementRate(totalsBase),
    },
    byPlatform,
    dailySeries,
    videoLeaderboard,
    topJobs,
  };
}
