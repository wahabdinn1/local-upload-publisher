import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import { getHubzSeasonMap, scanHubzProjects } from "@/features/hubz-importer/scanner";
import { LibraryClient } from "@/features/library/library-client";

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  const [videos, scan] = await Promise.all([
    prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { jobs: true } },
        jobs: {
          where: { status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED"] } },
          select: { platform: true },
        },
      },
    }),
    scanHubzProjects(),
  ]);

  const seasonBySlug = new Map(scan.projects.map((p) => [p.slug, p.season]));
  const fallbackSeasons = seasonBySlug.size === 0 ? getHubzSeasonMap() : null;

  const initialVideos = videos.map((v) => ({
    id: v.id,
    sourceProjectSlug: v.sourceProjectSlug,
    season: v.sourceProjectSlug
      ? (seasonBySlug.get(v.sourceProjectSlug) ?? fallbackSeasons?.get(v.sourceProjectSlug) ?? null)
      : null,
    originalName: v.originalName,
    storagePath: v.storagePath,
    thumbnail9x16Path: v.thumbnail9x16Path,
    thumbnail16x9Path: v.thumbnail16x9Path,
    subtitlePath: v.subtitlePath,
    sizeBytes: v.sizeBytes,
    durationMs: v.durationMs,
    width: v.width,
    height: v.height,
    fps: v.fps,
    videoCodec: v.videoCodec,
    audioCodec: v.audioCodec,
    kit: safeJsonParse<ParsedHubzKit>(v.importedKitJson),
    jobCount: v._count.jobs,
    publishedPlatforms: Array.from(new Set(v.jobs.map((j) => j.platform))),
    createdAt: v.createdAt.toISOString(),
  }));

  return <LibraryClient initialVideos={initialVideos} initialScan={scan} />;
}
