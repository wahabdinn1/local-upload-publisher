import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import { getHubzSeasonMap } from "@/features/hubz-importer/scanner";
import { BatchComposerClient } from "@/features/composer/batch-composer-client";

export const dynamic = "force-dynamic";

export default async function ComposePage({
  searchParams,
}: {
  searchParams: Promise<{ videos?: string }>;
}) {
  const params = await searchParams;
  const preselectedIds = params.videos
    ? params.videos.split(",").map((s) => s.trim()).filter(Boolean)
    : [];

  const [videos, accounts, ytCategorySetting] = await Promise.all([
    prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        jobs: {
          where: { status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED"] } },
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
  ]);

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
      initialSelectedIds={preselectedIds}
      defaultYoutubeCategoryId={ytCategorySetting?.value || "27"}
    />
  );
}
