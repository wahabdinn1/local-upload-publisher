import fs from "node:fs";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { resolveSafeMediaPath } from "@/lib/media/ffprobe";
import { prisma } from "@/lib/prisma";
import { listAllowedThumbnailRelPaths } from "@/features/hubz-importer/parser";
import { isZeroCopyHubzStoragePath } from "@/features/hubz-importer/scanner";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const result = await prisma.$transaction(async (tx) => {
    const video = await tx.video.findUnique({
      where: { id },
      include: {
        jobs: {
          where: { status: "PROCESSING" },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (!video) {
      return { status: "not_found" as const };
    }
    if (video.jobs.length > 0) {
      return { status: "processing" as const };
    }
    await tx.video.delete({ where: { id } });
    return { status: "deleted" as const, video };
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "Video not found." }, { status: 404 });
  }
  if (result.status === "processing") {
    return NextResponse.json(
      { error: "Cannot delete this video while an upload is in progress." },
      { status: 409 }
    );
  }

  const { video } = result;
  const cleanupRelPaths = new Set<string>(
    [
      // Never unlink original MP4 in HUBZ_PROJECTS_ROOT when using zero-copy storagePath
      isZeroCopyHubzStoragePath(video.storagePath) ? null : video.storagePath,
      ...listAllowedThumbnailRelPaths(video),
      video.subtitlePath,
      `derivatives/ig-hd-${video.id}.mp4`,
    ].filter((rel): rel is string => Boolean(rel))
  );

  for (const rel of cleanupRelPaths) {
    try {
      const fullPath = resolveSafeMediaPath(rel);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failures
    }
  }

  return NextResponse.json({ ok: true });
}
