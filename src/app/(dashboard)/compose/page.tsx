import { prisma } from "@/lib/prisma";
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
      select: { id: true, platform: true, displayName: true },
    }),
    prisma.appSetting.findUnique({
      where: { key: "defaultYoutubeCategoryId" },
    }),
  ]);

  const serializedVideos = videos.map((v) => ({
    id: v.id,
    sourceProjectSlug: v.sourceProjectSlug,
    originalName: v.originalName,
    thumbnail9x16Path: v.thumbnail9x16Path,
    thumbnail16x9Path: v.thumbnail16x9Path,
    subtitlePath: v.subtitlePath,
    durationMs: v.durationMs,
    width: v.width,
    height: v.height,
    kit: v.importedKitJson ? JSON.parse(v.importedKitJson) : null,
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
