import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateAnalyticsDashboard,
  buildPaginationItems,
  buildVideoComparisonDataset,
  computeEngagementRate,
  computeViewsPerDay,
  extractTikTokVideoId,
  groupDailySeriesByGranularity,
  parseFacebookVideoMetrics,
  parseInstagramMediaMetrics,
  parseTikTokVideoMetrics,
  classifyVelocity,
  parseYouTubeAnalyticsReport,
  parseYouTubeVideoStatistics,
  resolveTrendBucketKey,
  sliceAnalyticsJobsForDateRange,
  toJakartaDateKey,
} from "./metrics";

test("parseYouTubeVideoStatistics parses string counters safely into integers", () => {
  const parsed = parseYouTubeVideoStatistics({
    viewCount: "1420",
    likeCount: "88",
    commentCount: "12",
  });
  assert.deepEqual(parsed, {
    views: 1420,
    likes: 88,
    comments: 12,
    shares: 0,
    saves: 0,
    reach: 0,
  });
});

test("parseFacebookVideoMetrics combines node fields and optional video_insights metrics", () => {
  const parsed = parseFacebookVideoMetrics(
    {
      views: 520,
      likes: { summary: { total_count: 34 } },
      comments: { summary: { total_count: 5 } },
    },
    {
      data: [
        { name: "total_video_views", values: [{ value: 640 }] },
        { name: "post_reach", values: [{ value: 490 }] },
      ],
    }
  );
  assert.equal(parsed.views, 640);
  assert.equal(parsed.likes, 34);
  assert.equal(parsed.comments, 5);
  assert.equal(parsed.reach, 490);
});

test("parseInstagramMediaMetrics handles Graph API v22 views/reach/saved/shares and graceful fallback without insights", () => {
  const withInsights = parseInstagramMediaMetrics(
    { like_count: 45, comments_count: 7 },
    {
      data: [
        { name: "views", values: [{ value: 980 }] },
        { name: "reach", values: [{ value: 760 }] },
        { name: "saved", values: [{ value: 19 }] },
        { name: "shares", values: [{ value: 11 }] },
      ],
    }
  );
  assert.deepEqual(withInsights, {
    views: 980,
    likes: 45,
    comments: 7,
    shares: 11,
    saves: 19,
    reach: 760,
  });

  const withoutInsights = parseInstagramMediaMetrics(
    { like_count: 14, comments_count: 3 },
    null
  );
  assert.deepEqual(withoutInsights, {
    views: 0,
    likes: 14,
    comments: 3,
    shares: 0,
    saves: 0,
    reach: 0,
  });
});

test("computeEngagementRate and aggregateAnalyticsDashboard build platform totals, daily series, and cross-platform video leaderboard", () => {
  assert.equal(computeEngagementRate({ views: 1000, likes: 50, comments: 10, shares: 5, saves: 15 }), 8);
  assert.equal(computeEngagementRate({ views: 0, likes: 5, comments: 1, shares: 0, saves: 0 }), 0);
  assert.equal(toJakartaDateKey(new Date("2026-11-25T18:30:00.000Z")), "2026-11-26");
  assert.equal(
    computeViewsPerDay(
      900,
      "2026-11-22T08:00:00.000Z",
      Date.parse("2026-11-25T08:00:00.000Z")
    ),
    300
  );
  // Same-day videos clamp denominator to 1 day so views/day never inflates artificially
  assert.equal(
    computeViewsPerDay(
      420,
      "2026-11-25T06:00:00.000Z",
      Date.parse("2026-11-25T08:00:00.000Z")
    ),
    420
  );

  const summary = aggregateAnalyticsDashboard([
    {
      jobId: "j-yt-1",
      videoId: "v-1",
      videoLabel: "dua-pengemis-buta-a4",
      videoTitle: "Dua Pengemis Buta",
      thumbnail9x16Path: null,
      durationMs: 65_000,
      platform: "YOUTUBE",
      publishedUrl: "https://youtube.com/shorts/abc",
      publishedAtIso: "2026-11-25T08:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-25", views: 300, likes: 20, comments: 2, shares: 0, saves: 0, reach: 0 },
        { dateKey: "2026-11-26", views: 800, likes: 55, comments: 6, shares: 0, saves: 0, reach: 0 },
      ],
    },
    {
      jobId: "j-fb-1",
      videoId: "v-1",
      videoLabel: "dua-pengemis-buta-a4",
      videoTitle: "Dua Pengemis Buta",
      thumbnail9x16Path: null,
      durationMs: 65_000,
      platform: "FACEBOOK",
      publishedUrl: "https://facebook.com/reel/123",
      publishedAtIso: "2026-11-25T10:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-26", views: 400, likes: 30, comments: 4, shares: 2, saves: 0, reach: 350 },
      ],
    },
    {
      jobId: "j-ig-1",
      videoId: "v-1",
      videoLabel: "dua-pengemis-buta-a4",
      videoTitle: "Dua Pengemis Buta",
      thumbnail9x16Path: null,
      durationMs: 65_000,
      platform: "INSTAGRAM",
      publishedUrl: "https://instagram.com/reel/xyz",
      publishedAtIso: "2026-11-25T11:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-26", views: 600, likes: 40, comments: 5, shares: 3, saves: 10, reach: 500 },
      ],
    },
    {
      jobId: "j-tt-1",
      videoId: "v-1",
      videoLabel: "dua-pengemis-buta-a4",
      videoTitle: "Dua Pengemis Buta",
      thumbnail9x16Path: null,
      durationMs: 65_000,
      platform: "TIKTOK",
      publishedUrl: "https://www.tiktok.com/@hubz/video/123",
      publishedAtIso: "2026-11-25T12:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-26", views: 200, likes: 15, comments: 2, shares: 1, saves: 3, reach: 190 },
      ],
    },
  ], Date.parse("2026-11-27T08:00:00.000Z"));

  assert.equal(summary.totals.views, 2000);
  assert.equal(summary.totals.likes, 140);
  assert.equal(summary.totals.comments, 17);
  assert.equal(summary.byPlatform.YOUTUBE.views, 800);
  assert.equal(summary.byPlatform.FACEBOOK.views, 400);
  assert.equal(summary.byPlatform.INSTAGRAM.views, 600);
  assert.equal(summary.byPlatform.TIKTOK.views, 200);
  assert.equal(summary.videoLeaderboard.length, 1);
  assert.equal(summary.videoLeaderboard[0].totalViews, 2000);
  assert.equal(summary.videoLeaderboard[0].durationMs, 65_000);
  assert.equal(summary.videoLeaderboard[0].firstPublishedAtIso, "2026-11-25T08:00:00.000Z");
  assert.equal(summary.videoLeaderboard[0].viewsPerDay, 1000);
  assert.equal(summary.videoLeaderboard[0].platformViews.YOUTUBE, 800);
  assert.equal(summary.videoLeaderboard[0].platformViews.FACEBOOK, 400);
  assert.equal(summary.videoLeaderboard[0].platformViews.INSTAGRAM, 600);
  assert.equal(summary.videoLeaderboard[0].platformViews.TIKTOK, 200);
  assert.equal(summary.dailySeries.length, 2);
  assert.equal(summary.dailySeries[1].views, 2000);
  assert.equal(summary.dailySeries[1].byPlatform.YOUTUBE, 800);
  assert.equal(summary.dailySeries[1].byPlatform.FACEBOOK, 400);
  assert.equal(summary.dailySeries[1].byPlatform.INSTAGRAM, 600);
  assert.equal(summary.dailySeries[1].byPlatform.TIKTOK, 200);

  assert.deepEqual(buildPaginationItems(1, 1), [1]);
  assert.deepEqual(buildPaginationItems(1, 4), [1, 2, 3, 4]);
  assert.deepEqual(buildPaginationItems(1, 8), [1, 2, "ellipsis", 7, 8]);
  assert.deepEqual(buildPaginationItems(4, 8), [1, "ellipsis", 3, 4, 5, "ellipsis", 8]);
  assert.deepEqual(buildPaginationItems(8, 8), [1, 2, "ellipsis", 7, 8]);
});

test("groupDailySeriesByGranularity rolls up cumulative snapshots into daily, weekly (Mon-Sun), and monthly buckets without double-counting", () => {
  const sample = [
    {
      dateKey: "2026-11-25", // Wed of week starting Mon 2026-11-23
      views: 400,
      likes: 20,
      comments: 2,
      shares: 0,
      saves: 0,
      reach: 0,
      byPlatform: { YOUTUBE: 350, FACEBOOK: 50, INSTAGRAM: 0, TIKTOK: 0 },
    },
    {
      dateKey: "2026-11-27", // Fri of same week
      views: 900,
      likes: 45,
      comments: 5,
      shares: 1,
      saves: 2,
      reach: 200,
      byPlatform: { YOUTUBE: 700, FACEBOOK: 120, INSTAGRAM: 80, TIKTOK: 0 },
    },
    {
      dateKey: "2026-12-02", // Wed of next week (Mon 2026-11-30) and next month (Dec 2026)
      views: 1500,
      likes: 80,
      comments: 10,
      shares: 4,
      saves: 9,
      reach: 500,
      byPlatform: { YOUTUBE: 1000, FACEBOOK: 300, INSTAGRAM: 200, TIKTOK: 0 },
    },
  ];

  const daily = groupDailySeriesByGranularity(sample, "daily");
  assert.equal(daily.length, 3);
  assert.equal(daily[0].label, "25 Nov");

  const weekly = groupDailySeriesByGranularity(sample, "weekly");
  assert.equal(weekly.length, 2);
  assert.equal(weekly[0].bucketKey, "2026-11-23");
  assert.equal(weekly[0].label, "Wk 23 Nov");
  assert.equal(weekly[0].views, 900); // latest in week, not 400+900
  assert.equal(weekly[1].bucketKey, "2026-11-30");
  assert.equal(weekly[1].views, 1500);

  const monthly = groupDailySeriesByGranularity(sample, "monthly");
  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].bucketKey, "2026-11");
  assert.equal(monthly[0].label, "Nov 2026");
  assert.equal(monthly[0].views, 900);
  assert.equal(monthly[1].bucketKey, "2026-12");
  assert.equal(monthly[1].label, "Dec 2026");
  assert.equal(monthly[1].views, 1500);

  assert.equal(resolveTrendBucketKey("2026-11-27", "daily"), "2026-11-27");
  assert.equal(resolveTrendBucketKey("2026-11-27", "weekly"), "2026-11-23");
  assert.equal(resolveTrendBucketKey("2026-11-27", "monthly"), "2026-11");
});

test("buildVideoComparisonDataset builds per-platform comparison points across views, likes, comments, and engagementRate", () => {
  const summary = aggregateAnalyticsDashboard([
    {
      jobId: "j1",
      videoId: "v1",
      videoLabel: "ep01-a",
      videoTitle: "Episode Satu Judul Sangat Panjang Sekali Untuk Tes",
      thumbnail9x16Path: null,
      platform: "YOUTUBE",
      publishedUrl: null,
      publishedAtIso: "2026-11-25T08:00:00.000Z",
      snapshots: [{ dateKey: "2026-11-26", views: 500, likes: 50, comments: 5, shares: 0, saves: 0, reach: 0 }],
    },
    {
      jobId: "j2",
      videoId: "v1",
      videoLabel: "ep01-a",
      videoTitle: "Episode Satu Judul Sangat Panjang Sekali Untuk Tes",
      thumbnail9x16Path: null,
      platform: "INSTAGRAM",
      publishedUrl: null,
      publishedAtIso: "2026-11-25T09:00:00.000Z",
      snapshots: [{ dateKey: "2026-11-26", views: 200, likes: 20, comments: 4, shares: 2, saves: 4, reach: 180 }],
    },
    {
      jobId: "j3",
      videoId: "v2",
      videoLabel: "ep02-b",
      videoTitle: "Episode Dua",
      thumbnail9x16Path: null,
      platform: "FACEBOOK",
      publishedUrl: null,
      publishedAtIso: "2026-11-25T10:00:00.000Z",
      snapshots: [{ dateKey: "2026-11-26", views: 300, likes: 15, comments: 3, shares: 0, saves: 0, reach: 260 }],
    },
  ]);

  const byViews = buildVideoComparisonDataset(summary.videoLeaderboard, ["v1", "v2"], "views");
  assert.equal(byViews.length, 2);
  assert.equal(byViews[0].YOUTUBE, 500);
  assert.equal(byViews[0].INSTAGRAM, 200);
  assert.equal(byViews[0].FACEBOOK, 0);
  assert.equal(byViews[0].total, 700);
  assert.ok(byViews[0].shortTitle.endsWith("…"));
  assert.equal(byViews[1].FACEBOOK, 300);

  const byLikes = buildVideoComparisonDataset(summary.videoLeaderboard, ["v2", "v1"], "likes");
  assert.equal(byLikes[0].videoId, "v2");
  assert.equal(byLikes[0].FACEBOOK, 15);
  assert.equal(byLikes[1].YOUTUBE, 50);

  const byEng = buildVideoComparisonDataset(summary.videoLeaderboard, ["v1"], "engagementRate");
  assert.equal(byEng[0].YOUTUBE, 11); // (50+5)/500 = 11%
  assert.equal(byEng[0].INSTAGRAM, 15); // (20+4+2+4)/200 = 15%
  assert.equal(byEng[0].publishedPlatforms.YOUTUBE, true);
  assert.equal(byEng[0].publishedPlatforms.FACEBOOK, false);
});

test("sliceAnalyticsJobsForDateRange computes period deltas against pre-cutoff baseline", () => {
  const jobs = [
    {
      jobId: "j-old",
      videoId: "v-old",
      videoLabel: "ep01",
      videoTitle: "Episode 1",
      thumbnail9x16Path: null,
      platform: "YOUTUBE" as const,
      publishedUrl: null,
      publishedAtIso: "2026-11-01T08:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-10", views: 1000, likes: 50, comments: 5, shares: 0, saves: 0, reach: 0 },
        { dateKey: "2026-11-24", views: 1400, likes: 70, comments: 8, shares: 0, saves: 0, reach: 0 },
        { dateKey: "2026-11-28", views: 1750, likes: 90, comments: 11, shares: 0, saves: 0, reach: 0 },
      ],
    },
    {
      jobId: "j-new",
      videoId: "v-new",
      videoLabel: "ep02",
      videoTitle: "Episode 2",
      thumbnail9x16Path: null,
      platform: "YOUTUBE" as const,
      publishedUrl: null,
      publishedAtIso: "2026-11-26T08:00:00.000Z",
      snapshots: [
        { dateKey: "2026-11-28", views: 300, likes: 20, comments: 2, shares: 0, saves: 0, reach: 0 },
      ],
    },
  ];

  // Cutoff 2026-11-25 -> baseline for j-old is 2026-11-24 (1400 views), j-new has no pre-cutoff baseline (0)
  const sliced = sliceAnalyticsJobsForDateRange(jobs, "2026-11-25");
  const summary = aggregateAnalyticsDashboard(sliced, Date.parse("2026-11-28T08:00:00.000Z"), {
    windowDays: 7,
  });

  // Period gain: j-old gained 350 views (1750 - 1400), j-new gained 300 views -> 650 total
  assert.equal(summary.totals.views, 650);
  assert.equal(summary.totals.likes, 40);
  assert.equal(summary.totals.comments, 5);

  // Older video viewsPerDay divides by capped windowDays (7), not lifetime 27 days
  const oldRow = summary.videoLeaderboard.find((r) => r.videoId === "v-old")!;
  assert.equal(oldRow.totalViews, 350);
  assert.equal(oldRow.viewsPerDay, 50);

  // Newer video (2 days old < 7) divides by actual age (2 days)
  const newRow = summary.videoLeaderboard.find((r) => r.videoId === "v-new")!;
  assert.equal(newRow.totalViews, 300);
  assert.equal(newRow.viewsPerDay, 150);

  // ALL range (null cutoff) preserves cumulative lifetime totals
  const lifetime = aggregateAnalyticsDashboard(sliceAnalyticsJobsForDateRange(jobs, null));
  assert.equal(lifetime.totals.views, 2050);
});

test("parseTikTokVideoMetrics and extractTikTokVideoId handle Display API v2 responses and URLs", () => {
  assert.deepEqual(
    parseTikTokVideoMetrics({
      view_count: 1450,
      like_count: 120,
      comment_count: 14,
      share_count: 9,
    }),
    { views: 1450, likes: 120, comments: 14, shares: 9, saves: 0, reach: 0 }
  );
  assert.equal(extractTikTokVideoId("7312345678901234567", null), "7312345678901234567");
  assert.equal(
    extractTikTokVideoId("v_pub_file~v2-1.999", "https://www.tiktok.com/@hubz/video/7399999999999999999"),
    "7399999999999999999"
  );
  assert.equal(extractTikTokVideoId("v_pub_file~v2-1.999", null), null);
});

test("parseYouTubeAnalyticsReport maps per-video retention metrics by header name", () => {
  const parsed = parseYouTubeAnalyticsReport({
    columnHeaders: [
      { name: "video" },
      { name: "views" },
      { name: "averageViewDuration" },
      { name: "averageViewPercentage" },
      { name: "estimatedMinutesWatched" },
    ],
    rows: [
      ["abc123", 1774, 45, 50.6, 893],
      ["def456", 32, 28, 37.8, 20],
    ],
  });
  assert.equal(parsed.size, 2);
  assert.deepEqual(parsed.get("abc123"), {
    impressions: null,
    ctr: null,
    avgViewDurationSec: 45,
    avgViewPercentage: 50.6,
    estimatedMinutesWatched: 893,
  });
  assert.equal(parsed.get("def456")?.avgViewPercentage, 37.8);
});

test("parseYouTubeAnalyticsReport returns empty map without a video dimension", () => {
  const parsed = parseYouTubeAnalyticsReport({
    columnHeaders: [{ name: "views" }],
    rows: [[20862]],
  });
  assert.equal(parsed.size, 0);
});

test("classifyVelocity gates HIT on both velocity and absolute weekly delta", () => {
  assert.equal(classifyVelocity(1.3, 9, 0.3), "FLAT");
  assert.equal(classifyVelocity(58, 406, 0.3), "HIT");
  assert.equal(classifyVelocity(0.1, 1, 0.3), "MISS");
  assert.equal(classifyVelocity(5, 100, 0), "-");
});
