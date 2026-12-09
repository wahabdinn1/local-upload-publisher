import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import { resolveVideoDisplayTitle } from "@/lib/video-title";
import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import { getHubzSeasonMap } from "@/features/hubz-importer/scanner";
import { BatchComposerClient } from "@/features/composer/batch-composer-client";
import type { OccupiedScheduleSlot } from "@/features/composer/schedule-slots";
import type { Platform } from "@/server/platforms/types";

export const dynamic = "force-dynamic";

const VALID_PLATFORMS = new Set<Platform>(["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"]);

function getSlotWindowStart(): Date {
  return new Date(Date.now() - 24 * 60 * 60 * 1000);
}

export default async function ComposePage({
  searchParams,
}: {
  searchParams: Promise<{ videos?: string; platform?: string; date?: string }>;
}) {
  const params = await searchParams;
  const preselectedIds = params.videos
    ? params.videos.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  const rawPlatform = params.platform?.toUpperCase() as Platform | undefined;
  const initialPlatform = rawPlatform && VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : null;
  const initialDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : null;

  const slotWindowStart = getSlotWindowStart();
  const [videos, accounts, ytCategorySetting, activeScheduledJobs] = await Promise.all([
    prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        jobs: {
          where: {
            status: {
              in: [
                "PUBLISHED",
                "PLATFORM_SCHEDULED",
                "SCHEDULED",
                "READY",
                "PROCESSING",
                "RETRY_WAIT",
              ],
            },
          },
          select: { platform: true, status: true },
        },
      },
    }),
    prisma.connectedAccount.findMany({
      where: { status: "CONNECTED" },
      select: { id: true, platform: true, displayName: true, scopes: true },
    }),
    prisma.appSetting.findUnique({
      where: { key: "defaultYoutubeCategoryId" },
    }),
    prisma.publishJob.findMany({
      where: {
        status: {
          in: ["SCHEDULED", "READY", "PROCESSING", "RETRY_WAIT", "PLATFORM_SCHEDULED"],
        },
        scheduledAtUtc: { gte: slotWindowStart },
      },
      orderBy: { scheduledAtUtc: "asc" },
      take: 300,
      select: {
        id: true,
        platform: true,
        title: true,
        scheduledAtUtc: true,
        video: {
          select: {
            sourceProjectSlug: true,
            originalName: true,
            importedKitJson: true,
          },
        },
      },
    }),
  ]);

  const occupiedSlots: OccupiedScheduleSlot[] = activeScheduledJobs
    .filter((j) => VALID_PLATFORMS.has(j.platform as Platform))
    .map((j) => ({
      jobId: j.id,
      platform: j.platform as Platform,
      scheduledAtUtc: j.scheduledAtUtc.toISOString(),
      displayTitle: resolveVideoDisplayTitle({
        jobTitle: j.title,
        metadataJson: j.video.importedKitJson,
        sourceProjectSlug: j.video.sourceProjectSlug,
        originalName: j.video.originalName,
      }),
    }));

  const seasonBySlug = getHubzSeasonMap();

  const serializedVideos = videos.map((v) => ({
    id: v.id,
    sourceProjectSlug: v.sourceProjectSlug,
    season: v.sourceProjectSlug ? (seasonBySlug.get(v.sourceProjectSlug) ?? null) : null,
    originalName: v.originalName,
    thumbnail9x16Path: v.thumbnail9x16Path,
    thumbnail16x9Path: v.thumbnail16x9Path,
    subtitlePath: v.subtitlePath,
    durationMs: v.durationMs,
    width: v.width,
    height: v.height,
    kit: safeJsonParse<ParsedHubzKit>(v.importedKitJson),
    publishedPlatforms: Array.from(new Set(v.jobs.map((j) => j.platform))),
  }));

  return (
    <BatchComposerClient
      videos={serializedVideos}
      accounts={accounts}
      occupiedSlots={occupiedSlots}
      initialSelectedIds={preselectedIds}
      initialPlatform={initialPlatform}
      initialDate={initialDate}
      defaultYoutubeCategoryId={ytCategorySetting?.value || "27"}
    />
  );
}
