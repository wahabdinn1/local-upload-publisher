import { prisma } from "@/lib/prisma";
import { scanHubzProjects } from "@/features/hubz-importer/scanner";
import { LibraryClient } from "@/features/library/library-client";

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  const [videos, scan] = await Promise.all([
    prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { jobs: true } } },
    }),
    scanHubzProjects(),
  ]);

  const initialVideos = videos.map((v) => ({
    id: v.id,
    sourceProjectSlug: v.sourceProjectSlug,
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
    kit: v.importedKitJson ? JSON.parse(v.importedKitJson) : null,
    jobCount: v._count.jobs,
    createdAt: v.createdAt.toISOString(),
  }));

  return <LibraryClient initialVideos={initialVideos} initialScan={scan} />;
}
