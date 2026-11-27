import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { getEnv, getMediaRoot } from "@/lib/env";
import { computeFileSha256, detectMimeType, probeMediaFile } from "@/lib/media/ffprobe";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const videos = await prisma.video.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { jobs: true } },
    },
  });

  return NextResponse.json({
    videos: videos.map((v) => ({
      ...v,
      kit: v.importedKitJson ? JSON.parse(v.importedKitJson) : null,
      jobCount: v._count.jobs,
    })),
  });
}

export async function POST(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "File video wajib dikirim." }, { status: 400 });
  }

  const maxBytes = getEnv().MAX_UPLOAD_MB * 1024 * 1024;
  if (file.size > maxBytes) {
    return NextResponse.json(
      { error: `Ukuran file melebihi batas ${getEnv().MAX_UPLOAD_MB} MB.` },
      { status: 413 }
    );
  }

  const ext = path.extname(file.name).toLowerCase();
  if (![".mp4", ".mov", ".webm"].includes(ext)) {
    return NextResponse.json(
      { error: "Format video didukung: .mp4, .mov, .webm." },
      { status: 400 }
    );
  }

  const destDir = path.join(getMediaRoot(), "videos");
  fs.mkdirSync(destDir, { recursive: true });
  const storedName = `${crypto.randomUUID()}${ext}`;
  const destPath = path.join(destDir, storedName);
  const buffer = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(destPath, buffer);

  const checksumSha256 = await computeFileSha256(destPath);
  const existing = await prisma.video.findUnique({ where: { checksumSha256 } });
  if (existing) {
    fs.unlinkSync(destPath);
    return NextResponse.json(
      { error: "Video identik (SHA-256 sama) sudah ada di Library.", video: existing },
      { status: 409 }
    );
  }

  const probe = await probeMediaFile(destPath);
  const video = await prisma.video.create({
    data: {
      originalName: file.name,
      storedName,
      storagePath: path.posix.join("videos", storedName),
      mimeType: detectMimeType(destPath),
      sizeBytes: file.size,
      durationMs: probe.durationMs,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      checksumSha256,
    },
  });

  return NextResponse.json({ video }, { status: 201 });
}
