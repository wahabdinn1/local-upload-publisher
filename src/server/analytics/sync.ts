import { getEnv } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/http";
import { getValidGoogleAccessToken } from "@/lib/oauth/google";
import { getValidMetaAccountToken } from "@/lib/oauth/meta";
import { getValidTikTokAccessToken } from "@/lib/oauth/tiktok";
import { prisma } from "@/lib/prisma";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import {
  type AnalyticsJobInput,
  type AnalyticsPlatform,
  extractTikTokVideoId,
  type MetricValues,
  parseFacebookVideoMetrics,
  parseInstagramMediaMetrics,
  parseTikTokVideoMetrics,
  parseYouTubeAnalyticsReport,
  parseYouTubeVideoStatistics,
  toJakartaDateKey,
  type YouTubeAnalyticsMetrics,
} from "./metrics";

export async function loadPublishedAnalyticsJobs(): Promise<AnalyticsJobInput[]> {
  const snapshotCutoff = toJakartaDateKey(new Date(Date.now() - 365 * 24 * 60 * 60 * 1000));
  const publishedJobs = await prisma.publishJob.findMany({
    where: {
      status: "PUBLISHED",
      platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] },
    },
    orderBy: { scheduledAtUtc: "desc" },
    // shortcut: 5000-row cap, paginate when published jobs exceed it
    take: 5000,
    include: {
      video: {
        select: {
          id: true,
          originalName: true,
          sourceProjectSlug: true,
          importedKitJson: true,
          thumbnail9x16Path: true,
          thumbnail16x9Path: true,
          durationMs: true,
        },
      },
      metricSnapshots: {
        where: { dateKey: { gte: snapshotCutoff } },
        orderBy: { dateKey: "asc" },
      },
    },
  });

  if (publishedJobs.length >= 5000) {
    console.warn(
      "[analytics] Published job loader hit the 5000-row cap; dashboard totals may be truncated."
    );
  }

  return publishedJobs.map((job) => ({
    jobId: job.id,
    videoId: job.video.id,
    videoLabel: job.video.sourceProjectSlug || job.video.originalName,
    videoTitle: resolveVideoDisplayTitle({
      jobTitle: job.title,
      metadataJson: job.video.importedKitJson,
      sourceProjectSlug: job.video.sourceProjectSlug,
      originalName: job.video.originalName,
    }),
    thumbnail9x16Path: job.video.thumbnail9x16Path || job.video.thumbnail16x9Path,
    durationMs: job.video.durationMs,
    platform: job.platform as AnalyticsPlatform,
    publishedUrl: job.publishedUrl,
    publishedAtIso: job.scheduledAtUtc.toISOString(),
    snapshots: job.metricSnapshots.map((snap) => ({
      dateKey: snap.dateKey,
      views: snap.views,
      likes: snap.likes,
      comments: snap.comments,
      shares: snap.shares,
      saves: snap.saves,
      reach: snap.reach,
      impressions: snap.impressions ?? null,
      ctr: snap.ctr ?? null,
      avgViewDurationSec: snap.avgViewDurationSec ?? null,
      avgViewPercentage: snap.avgViewPercentage ?? null,
      estimatedMinutesWatched: snap.estimatedMinutesWatched ?? null,
    })),
  }));
}

const YT_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
const TIKTOK_VIDEO_FIELDS =
  "id,title,video_description,create_time,share_url,view_count,like_count,comment_count,share_count";
const TIKTOK_VIDEO_QUERY_URL = `https://open.tiktokapis.com/v2/video/query/?fields=${encodeURIComponent(TIKTOK_VIDEO_FIELDS)}`;
const TIKTOK_VIDEO_LIST_URL = `https://open.tiktokapis.com/v2/video/list/?fields=${encodeURIComponent(TIKTOK_VIDEO_FIELDS)}`;

export type AnalyticsSyncResult = {
  syncedJobs: number;
  failedJobs: number;
  byPlatform: Record<AnalyticsPlatform, number>;
  instagramInsightsLimited: boolean;
  /** True when at least one YouTube Analytics extended-metrics batch succeeded. */
  extendedSynced: boolean;
  syncedAt: string;
  errors: string[];
};

async function upsertSnapshot(jobId: string, dateKey: string, metrics: MetricValues, now: Date) {
  await prisma.postMetricSnapshot.upsert({
    where: { jobId_dateKey: { jobId, dateKey } },
    // Extended fields: undefined (not null) so light syncs without Analytics
    // data never wipe values written by the weekly extended sync.
    create: {
      jobId,
      dateKey,
      views: metrics.views,
      likes: metrics.likes,
      comments: metrics.comments,
      shares: metrics.shares,
      saves: metrics.saves,
      reach: metrics.reach,
      impressions: metrics.impressions ?? undefined,
      ctr: metrics.ctr ?? undefined,
      avgViewDurationSec: metrics.avgViewDurationSec ?? undefined,
      avgViewPercentage: metrics.avgViewPercentage ?? undefined,
      estimatedMinutesWatched: metrics.estimatedMinutesWatched ?? undefined,
      syncedAt: now,
    },
    update: {
      views: metrics.views,
      likes: metrics.likes,
      comments: metrics.comments,
      shares: metrics.shares,
      saves: metrics.saves,
      reach: metrics.reach,
      impressions: metrics.impressions ?? undefined,
      ctr: metrics.ctr ?? undefined,
      avgViewDurationSec: metrics.avgViewDurationSec ?? undefined,
      avgViewPercentage: metrics.avgViewPercentage ?? undefined,
      estimatedMinutesWatched: metrics.estimatedMinutesWatched ?? undefined,
      syncedAt: now,
    },
  });
}

function isMetaPermissionError(
  status: number,
  payload: { error?: { code?: number; message?: string } } | null
): boolean {
  const code = payload?.error?.code;
  const msg = (payload?.error?.message ?? "").toLowerCase();
  return (
    status === 403 ||
    code === 10 ||
    code === 200 ||
    msg.includes("permission") ||
    msg.includes("instagram_manage_insights") ||
    msg.includes("read_insights")
  );
}

export async function syncAllPublishedMetrics(opts?: {
  now?: Date;
  videoId?: string;
  /**
   * When true, also fetch YouTube Analytics extended metrics (retention).
   * The worker's frequent light syncs pass false; the weekly Sunday job
   * (and manual UI syncs) pass true.
   */
  extended?: boolean;
}): Promise<AnalyticsSyncResult> {
  const now = opts?.now ?? new Date();
  const extended = opts?.extended ?? false;
  const dateKey = toJakartaDateKey(now);
  const graphVersion = getEnv().META_GRAPH_API_VERSION;

  const jobs = await prisma.publishJob.findMany({
    where: {
      status: "PUBLISHED",
      ...(opts?.videoId ? { videoId: opts.videoId } : {}),
      OR: [{ remotePostId: { not: null } }, { publishedUrl: { not: null } }],
      platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] },
    },
    select: {
      id: true,
      platform: true,
      accountId: true,
      remotePostId: true,
      publishedUrl: true,
      caption: true,
      scheduledAtUtc: true,
      updatedAt: true,
    },
  });

  const result: AnalyticsSyncResult = {
    syncedJobs: 0,
    failedJobs: 0,
    byPlatform: { YOUTUBE: 0, FACEBOOK: 0, INSTAGRAM: 0, TIKTOK: 0 },
    instagramInsightsLimited: false,
    extendedSynced: false,
    syncedAt: now.toISOString(),
    errors: [],
  };

  if (jobs.length === 0) {
    if (!opts?.videoId) {
      await saveSyncSettings(now, false);
    }
    return result;
  }

  // Fallback accounts per platform when a historical job has null accountId
  const connectedAccounts = await prisma.connectedAccount.findMany({
    where: {
      status: "CONNECTED",
      platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] },
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true, platform: true },
  });
  const fallbackByPlatform = new Map<string, string>();
  for (const acc of connectedAccounts) {
    if (!fallbackByPlatform.has(acc.platform)) {
      fallbackByPlatform.set(acc.platform, acc.id);
    }
  }

  // 1. YouTube (batched up to 50 video IDs per call = 1 quota unit)
  const ytByAccount = new Map<string, typeof jobs>();
  for (const job of jobs) {
    if (job.platform !== "YOUTUBE" || !job.remotePostId) continue;
    const accId = job.accountId ?? fallbackByPlatform.get("YOUTUBE");
    if (!accId) {
      result.failedJobs += 1;
      continue;
    }
    const list = ytByAccount.get(accId) ?? [];
    list.push(job);
    ytByAccount.set(accId, list);
  }

  for (const [accountId, accountJobs] of ytByAccount.entries()) {
    try {
      const { accessToken } = await getValidGoogleAccessToken(accountId);

      // Extended metrics via YouTube Analytics API (best-effort: requires
      // yt-analytics.readonly scope). Per-video reports MUST use
      // filters=video==... (unfiltered dimensions=video queries return HTTP
      // 400 "query is not supported"). Impressions/CTR identifiers are not
      // exposed by this endpoint (verified live), so those fields stay null;
      // the supported retention metrics below are what Phase 6 needs.
      const ytAnalytics = new Map<string, YouTubeAnalyticsMetrics>();
      try {
        if (!extended) {
          // Light sync: extended Analytics metrics are fetched only by the weekly job.
        } else {
        const earliest = accountJobs.reduce(
          (min, j) => (j.scheduledAtUtc < min ? j.scheduledAtUtc : min),
          accountJobs[0]?.scheduledAtUtc ?? new Date()
        );
        const ytIds = accountJobs.map((j) => j.remotePostId!).filter(Boolean);
        for (let i = 0; i < ytIds.length; i += 50) {
          const batchIds = ytIds.slice(i, i + 50);
          const analyticsParams = new URLSearchParams({
            ids: "channel==MINE",
            startDate: earliest.toISOString().slice(0, 10),
            endDate: toJakartaDateKey(now),
            dimensions: "video",
            filters: `video==${batchIds.join(",")}`,
            metrics: "views,averageViewDuration,averageViewPercentage,estimatedMinutesWatched",
          });
          const analyticsRes = await fetchWithTimeout(
            `https://youtubeanalytics.googleapis.com/v2/reports?${analyticsParams.toString()}`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (analyticsRes.ok) {
            const analyticsData = (await analyticsRes.json().catch(() => ({}))) as {
              columnHeaders?: Array<{ name?: string }>;
              rows?: unknown[][];
            };
            for (const [videoId, m] of parseYouTubeAnalyticsReport(analyticsData)) {
              ytAnalytics.set(videoId, m);
            }
            result.extendedSynced = true;
          } else {
            const body = await analyticsRes.text().catch(() => "");
            result.errors.push(
              `YouTube Analytics metrics unavailable (HTTP ${analyticsRes.status}: ${body.slice(0, 180)}); statistics-only sync continued.`
            );
          }
        }
        }
      } catch {
        result.errors.push(
          "YouTube Analytics metrics unavailable; statistics-only sync continued."
        );
      }

      for (let i = 0; i < accountJobs.length; i += 50) {
        const batch = accountJobs.slice(i, i + 50);
        const ids = batch.map((j) => j.remotePostId!).join(",");
        const res = await fetchWithTimeout(
          `${YT_VIDEOS_URL}?part=statistics&id=${encodeURIComponent(ids)}`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!res.ok) {
          result.failedJobs += batch.length;
          result.errors.push(`YouTube statistics sync failed (HTTP ${res.status}).`);
          continue;
        }
        const data = (await res.json().catch(() => ({}))) as {
          items?: Array<{
            id?: string;
            statistics?: {
              viewCount?: string;
              likeCount?: string;
              commentCount?: string;
            };
          }>;
        };
        const byId = new Map(
          (data.items ?? []).filter((it) => Boolean(it.id)).map((it) => [it.id!, it])
        );
        for (const job of batch) {
          const item = byId.get(job.remotePostId!);
          if (!item) {
            result.failedJobs += 1;
            continue;
          }
          const metrics = {
            ...parseYouTubeVideoStatistics(item.statistics),
            ...(ytAnalytics.get(job.remotePostId!) ?? {}),
          };
          await upsertSnapshot(job.id, dateKey, metrics, now);
          result.syncedJobs += 1;
          result.byPlatform.YOUTUBE += 1;
        }
      }
    } catch (err) {
      result.failedJobs += accountJobs.length;
      result.errors.push(
        `YouTube sync error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // 2. Facebook (node fields + best-effort video_insights)
  const fbJobs = jobs.filter((j) => j.platform === "FACEBOOK" && j.remotePostId);
  const fbTokenCache = new Map<string, string>();
  for (let fbi = 0; fbi < fbJobs.length; fbi += 5) {
    await Promise.all(
      fbJobs.slice(fbi, fbi + 5).map(async (job) => {
    const accId = job.accountId ?? fallbackByPlatform.get("FACEBOOK");
    if (!accId || !job.remotePostId) {
      result.failedJobs += 1;
      return;
    }
    try {
      let token = fbTokenCache.get(accId);
      if (!token) {
        const resolved = await getValidMetaAccountToken(accId, "FACEBOOK");
        token = resolved.accessToken;
        fbTokenCache.set(accId, token);
      }

      const nodeUrl = new URL(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(job.remotePostId)}`
      );
      nodeUrl.searchParams.set("fields", "views,likes.summary(true),comments.summary(true)");
      nodeUrl.searchParams.set("access_token", token);

      const nodeRes = await fetchWithTimeout(nodeUrl.toString());
      const nodeData = (await nodeRes.json().catch(() => ({}))) as {
        views?: number;
        likes?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
        error?: { message?: string };
      };
      if (!nodeRes.ok || nodeData.error) {
        result.failedJobs += 1;
        result.errors.push(
          `Facebook sync (${job.remotePostId}): ${nodeData.error?.message ?? `HTTP ${nodeRes.status}`}`
        );
        return;
      }

      // Best-effort video_insights for higher-resolution views and unique reach
      let insightsData: {
        data?: Array<{ name?: string; values?: Array<{ value?: unknown }> }>;
      } | null = null;
      const insUrl = new URL(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(job.remotePostId)}/video_insights`
      );
      insUrl.searchParams.set("metric", "total_video_views,post_reach");
      insUrl.searchParams.set("access_token", token);
      const insRes = await fetchWithTimeout(insUrl.toString()).catch(() => null);
      if (insRes?.ok) {
        insightsData = (await insRes.json().catch(() => null)) as typeof insightsData;
      }

      const metrics = parseFacebookVideoMetrics(nodeData, insightsData);
      await upsertSnapshot(job.id, dateKey, metrics, now);
      result.syncedJobs += 1;
      result.byPlatform.FACEBOOK += 1;
    } catch (err) {
      result.failedJobs += 1;
      result.errors.push(
        `Facebook sync error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
      })
    );
  }

  // 3. Instagram (like_count & comments_count + best-effort Graph API v22 views/reach/saved/shares)
  const igJobs = jobs.filter((j) => j.platform === "INSTAGRAM" && j.remotePostId);
  const igTokenCache = new Map<string, string>();
  for (let igi = 0; igi < igJobs.length; igi += 5) {
    await Promise.all(
      igJobs.slice(igi, igi + 5).map(async (job) => {
    const accId = job.accountId ?? fallbackByPlatform.get("INSTAGRAM");
    if (!accId || !job.remotePostId) {
      result.failedJobs += 1;
      return;
    }
    try {
      let token = igTokenCache.get(accId);
      if (!token) {
        const resolved = await getValidMetaAccountToken(accId, "INSTAGRAM");
        token = resolved.accessToken;
        igTokenCache.set(accId, token);
      }

      const mediaUrl = new URL(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(job.remotePostId)}`
      );
      mediaUrl.searchParams.set("fields", "like_count,comments_count");
      mediaUrl.searchParams.set("access_token", token);
      const mediaRes = await fetchWithTimeout(mediaUrl.toString());
      const mediaData = (await mediaRes.json().catch(() => ({}))) as {
        like_count?: number;
        comments_count?: number;
        error?: { code?: number; message?: string };
      };
      if (!mediaRes.ok || mediaData.error) {
        result.failedJobs += 1;
        result.errors.push(
          `Instagram sync (${job.remotePostId}): ${mediaData.error?.message ?? `HTTP ${mediaRes.status}`}`
        );
        return;
      }

      // Graph API v22.0 universal views metric (plays & impressions deprecated for Reels)
      type IgInsightsResponse = {
        data?: Array<{
          name?: string;
          values?: Array<{ value?: unknown }>;
          total_value?: { value?: unknown };
        }>;
        error?: { code?: number; message?: string };
      };
      let insightsData: IgInsightsResponse | null = null;
      const insUrl = new URL(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(job.remotePostId)}/insights`
      );
      insUrl.searchParams.set("metric", "views,reach,saved,shares");
      insUrl.searchParams.set("access_token", token);
      const insRes = await fetchWithTimeout(insUrl.toString()).catch(() => null);
      if (insRes) {
        const parsed = (await insRes.json().catch(() => null)) as IgInsightsResponse | null;
        if (insRes.ok && parsed && !parsed.error) {
          insightsData = parsed;
        } else if (isMetaPermissionError(insRes.status, parsed)) {
          result.instagramInsightsLimited = true;
        }
      }

      const metrics = parseInstagramMediaMetrics(mediaData, insightsData);
      await upsertSnapshot(job.id, dateKey, metrics, now);
      result.syncedJobs += 1;
      result.byPlatform.INSTAGRAM += 1;
    } catch (err) {
      result.failedJobs += 1;
      result.errors.push(
        `Instagram sync error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
      })
    );
  }

  // 4. TikTok (Display API v2 /v2/video/query/ + /v2/video/list/ when video.list scope is granted)
  type TikTokVideoItem = {
    id?: string;
    title?: string;
    video_description?: string;
    create_time?: number;
    share_url?: string;
    view_count?: number;
    like_count?: number;
    comment_count?: number;
    share_count?: number;
  };
  const ttByAccount = new Map<string, typeof jobs>();
  for (const job of jobs) {
    if (job.platform !== "TIKTOK") continue;
    const accId = job.accountId ?? fallbackByPlatform.get("TIKTOK");
    if (!accId) continue;
    const list = ttByAccount.get(accId) ?? [];
    list.push(job);
    ttByAccount.set(accId, list);
  }

  for (const [accountId, accountJobs] of ttByAccount.entries()) {
    try {
      const { accessToken, scopes } = await getValidTikTokAccessToken(accountId);
      if (!scopes.includes("video.list")) {
        continue;
      }

      const knownIdJobs: Array<{ job: (typeof accountJobs)[number]; videoId: string }> = [];
      const unmappedJobs: Array<(typeof accountJobs)[number]> = [];
      for (const job of accountJobs) {
        const videoId = extractTikTokVideoId(job.remotePostId, job.publishedUrl);
        if (videoId) {
          knownIdJobs.push({ job, videoId });
        } else {
          unmappedJobs.push(job);
        }
      }

      for (let i = 0; i < knownIdJobs.length; i += 20) {
        const batch = knownIdJobs.slice(i, i + 20);
        const res = await fetchWithTimeout(TIKTOK_VIDEO_QUERY_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json; charset=UTF-8",
          },
          body: JSON.stringify({
            filters: { video_ids: batch.map((b) => b.videoId) },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          data?: { videos?: TikTokVideoItem[] };
          error?: { code?: string; message?: string };
        };
        if (!res.ok || (data.error?.code && data.error.code !== "ok")) {
          result.failedJobs += batch.length;
          result.errors.push(
            `TikTok video query failed: ${data.error?.message ?? `HTTP ${res.status}`}`
          );
          continue;
        }
        const byId = new Map(
          (data.data?.videos ?? []).filter((v) => Boolean(v.id)).map((v) => [v.id!, v])
        );
        for (const { job, videoId } of batch) {
          const item = byId.get(videoId);
          if (!item) continue;
          const metrics = parseTikTokVideoMetrics(item);
          await upsertSnapshot(job.id, dateKey, metrics, now);
          if (!job.publishedUrl && item.share_url) {
            await prisma.publishJob
              .update({
                where: { id: job.id },
                data: { publishedUrl: item.share_url, remotePostId: item.id ?? job.remotePostId },
              })
              .catch(() => null);
          }
          result.syncedJobs += 1;
          result.byPlatform.TIKTOK += 1;
        }
      }

      if (unmappedJobs.length > 0) {
        const listRes = await fetchWithTimeout(TIKTOK_VIDEO_LIST_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json; charset=UTF-8",
          },
          body: JSON.stringify({ max_count: 20 }),
        });
        const listData = (await listRes.json().catch(() => ({}))) as {
          data?: { videos?: TikTokVideoItem[] };
          error?: { code?: string; message?: string };
        };
        if (listRes.ok && (!listData.error?.code || listData.error.code === "ok")) {
          const videos = listData.data?.videos ?? [];
          const usedVideoIds = new Set(knownIdJobs.map((k) => k.videoId));
          const normalizePrefix = (s: string) =>
            s.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 28);

          for (const job of unmappedJobs) {
            const targetPrefix = normalizePrefix(job.caption || "");
            const jobSec = Math.floor(job.updatedAt.getTime() / 1000);
            const matched =
              videos.find((v) => {
                if (!v.id || usedVideoIds.has(v.id)) return false;
                const candidate = normalizePrefix(v.video_description || v.title || "");
                return Boolean(targetPrefix && candidate && candidate.startsWith(targetPrefix));
              }) ??
              videos.find(
                (v) =>
                  Boolean(v.id) &&
                  !usedVideoIds.has(v.id!) &&
                  typeof v.create_time === "number" &&
                  Math.abs(v.create_time - jobSec) <= 30 * 60
              );
            if (!matched?.id) continue;
            usedVideoIds.add(matched.id);
            const metrics = parseTikTokVideoMetrics(matched);
            await upsertSnapshot(job.id, dateKey, metrics, now);
            await prisma.publishJob
              .update({
                where: { id: job.id },
                data: {
                  remotePostId: matched.id,
                  ...(matched.share_url && !job.publishedUrl
                    ? { publishedUrl: matched.share_url }
                    : {}),
                },
              })
              .catch(() => null);
            result.syncedJobs += 1;
            result.byPlatform.TIKTOK += 1;
          }
        }
      }
    } catch (err) {
      result.failedJobs += accountJobs.length;
      result.errors.push(
        `TikTok sync error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (!opts?.videoId || igJobs.length > 0) {
    await saveSyncSettings(now, result.instagramInsightsLimited);
  } else {
    await prisma.appSetting
      .upsert({
        where: { key: "analytics.lastSyncedAt" },
        create: { key: "analytics.lastSyncedAt", value: now.toISOString() },
        update: { value: now.toISOString() },
      })
      .catch(() => null);
  }
  return result;
}

async function saveSyncSettings(now: Date, instagramInsightsLimited: boolean) {
  await Promise.all([
    prisma.appSetting
      .upsert({
        where: { key: "analytics.lastSyncedAt" },
        create: { key: "analytics.lastSyncedAt", value: now.toISOString() },
        update: { value: now.toISOString() },
      })
      .catch(() => null),
    prisma.appSetting
      .upsert({
        where: { key: "analytics.instagramInsightsLimited" },
        create: {
          key: "analytics.instagramInsightsLimited",
          value: instagramInsightsLimited ? "true" : "false",
        },
        update: { value: instagramInsightsLimited ? "true" : "false" },
      })
      .catch(() => null),
  ]);
}
