import { getEnv } from "@/lib/env";
import { getValidGoogleAccessToken } from "@/lib/oauth/google";
import { getValidMetaAccountToken } from "@/lib/oauth/meta";
import { prisma } from "@/lib/prisma";
import {
  type AnalyticsPlatform,
  type MetricValues,
  parseFacebookVideoMetrics,
  parseInstagramMediaMetrics,
  parseYouTubeVideoStatistics,
  toJakartaDateKey,
} from "./metrics";

const YT_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

export type AnalyticsSyncResult = {
  syncedJobs: number;
  failedJobs: number;
  byPlatform: Record<AnalyticsPlatform, number>;
  instagramInsightsLimited: boolean;
  syncedAt: string;
  errors: string[];
};

async function upsertSnapshot(jobId: string, dateKey: string, metrics: MetricValues, now: Date) {
  await prisma.postMetricSnapshot.upsert({
    where: { jobId_dateKey: { jobId, dateKey } },
    create: {
      jobId,
      dateKey,
      views: metrics.views,
      likes: metrics.likes,
      comments: metrics.comments,
      shares: metrics.shares,
      saves: metrics.saves,
      reach: metrics.reach,
      syncedAt: now,
    },
    update: {
      views: metrics.views,
      likes: metrics.likes,
      comments: metrics.comments,
      shares: metrics.shares,
      saves: metrics.saves,
      reach: metrics.reach,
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
}): Promise<AnalyticsSyncResult> {
  const now = opts?.now ?? new Date();
  const dateKey = toJakartaDateKey(now);
  const graphVersion = getEnv().META_GRAPH_API_VERSION;

  const jobs = await prisma.publishJob.findMany({
    where: {
      status: "PUBLISHED",
      remotePostId: { not: null },
      platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM"] },
    },
    select: {
      id: true,
      platform: true,
      accountId: true,
      remotePostId: true,
    },
  });

  const result: AnalyticsSyncResult = {
    syncedJobs: 0,
    failedJobs: 0,
    byPlatform: { YOUTUBE: 0, FACEBOOK: 0, INSTAGRAM: 0 },
    instagramInsightsLimited: false,
    syncedAt: now.toISOString(),
    errors: [],
  };

  if (jobs.length === 0) {
    await saveSyncSettings(now, false);
    return result;
  }

  // Fallback accounts per platform when a historical job has null accountId
  const connectedAccounts = await prisma.connectedAccount.findMany({
    where: { status: "CONNECTED", platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM"] } },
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
      for (let i = 0; i < accountJobs.length; i += 50) {
        const batch = accountJobs.slice(i, i + 50);
        const ids = batch.map((j) => j.remotePostId!).join(",");
        const res = await fetch(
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
          const metrics = parseYouTubeVideoStatistics(item.statistics);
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
  for (const job of fbJobs) {
    const accId = job.accountId ?? fallbackByPlatform.get("FACEBOOK");
    if (!accId || !job.remotePostId) {
      result.failedJobs += 1;
      continue;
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

      const nodeRes = await fetch(nodeUrl.toString());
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
        continue;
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
      const insRes = await fetch(insUrl.toString()).catch(() => null);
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
  }

  // 3. Instagram (like_count & comments_count + best-effort Graph API v22 views/reach/saved/shares)
  const igJobs = jobs.filter((j) => j.platform === "INSTAGRAM" && j.remotePostId);
  const igTokenCache = new Map<string, string>();
  for (const job of igJobs) {
    const accId = job.accountId ?? fallbackByPlatform.get("INSTAGRAM");
    if (!accId || !job.remotePostId) {
      result.failedJobs += 1;
      continue;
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
      const mediaRes = await fetch(mediaUrl.toString());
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
        continue;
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
      const insRes = await fetch(insUrl.toString()).catch(() => null);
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
  }

  await saveSyncSettings(now, result.instagramInsightsLimited);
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
