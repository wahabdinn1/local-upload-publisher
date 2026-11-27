import fs from "node:fs";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { resolveSafeMediaPath } from "@/lib/media/ffprobe";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const video = await prisma.video.findUnique({ where: { id } });
  if (!video) {
    return NextResponse.json({ error: "Video tidak ditemukan." }, { status: 404 });
  }

  await prisma.video.delete({ where: { id } });

  for (const rel of [
    video.storagePath,
    video.thumbnail9x16Path,
    video.thumbnail16x9Path,
    video.subtitlePath,
  ]) {
    if (!rel) continue;
    try {
      const fullPath = resolveSafeMediaPath(rel);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failures
    }
  }

  return NextResponse.json({ ok: true });
}
