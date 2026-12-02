import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { getEnv, getMediaRoot } from "@/lib/env";
import { detectMimeType, probeMediaFile } from "@/lib/media/ffprobe";
import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import { getHubzSeasonMap } from "@/features/hubz-importer/scanner";

export async function GET(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const rawLimit = Number(searchParams.get("limit"));
  const take =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 200;

  const videos = await prisma.video.findMany({
    orderBy: { createdAt: "desc" },
    take,
    include: {
      _count: { select: { jobs: true } },
      jobs: {
        where: { status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED"] } },
        select: { platform: true },
      },
    },
  });

  const seasonBySlug = getHubzSeasonMap();

  return NextResponse.json({
    videos: videos.map((v) => ({
      ...v,
      season: v.sourceProjectSlug ? (seasonBySlug.get(v.sourceProjectSlug) ?? null) : null,
      kit: safeJsonParse(v.importedKitJson),
      jobCount: v._count.jobs,
      publishedPlatforms: Array.from(new Set(v.jobs.map((j) => j.platform))),
    })),
  });
}

export async function POST(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Video file is required." }, { status: 400 });
  }

  const maxUploadMb = getEnv().MAX_UPLOAD_MB;
  const maxBytes = maxUploadMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return NextResponse.json(
      { error: `File size exceeds the ${maxUploadMb} MB limit.` },
      { status: 413 }
    );
  }

  const ext = path.extname(file.name).toLowerCase();
  if (![".mp4", ".mov", ".webm"].includes(ext)) {
    return NextResponse.json(
      { error: "Supported video formats: .mp4, .mov, .webm." },
      { status: 400 }
    );
  }

  const destDir = path.join(getMediaRoot(), "videos");
  fs.mkdirSync(destDir, { recursive: true });
  const storedName = `${crypto.randomUUID()}${ext}`;
  const destPath = path.join(destDir, storedName);

  const hash = crypto.createHash("sha256");
  let bytesWritten = 0;
  const hashAndLimit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesWritten += chunk.length;
      if (bytesWritten > maxBytes) {
        callback(new Error("UPLOAD_TOO_LARGE"));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(file.stream() as unknown as NodeWebReadableStream),
      hashAndLimit,
      fs.createWriteStream(destPath)
    );
  } catch (err) {
    fs.rmSync(destPath, { force: true });
    if (err instanceof Error && err.message === "UPLOAD_TOO_LARGE") {
      return NextResponse.json(
        { error: `File size exceeds the ${maxUploadMb} MB limit.` },
        { status: 413 }
      );
    }
    return NextResponse.json({ error: "Failed to save uploaded video." }, { status: 500 });
  }

  const checksumSha256 = hash.digest("hex");
  const existing = await prisma.video.findUnique({ where: { checksumSha256 } });
  if (existing) {
    fs.rmSync(destPath, { force: true });
    return NextResponse.json(
      { error: "An identical video (same SHA-256) already exists in Library.", video: existing },
      { status: 409 }
    );
  }

  try {
    const probe = await probeMediaFile(destPath);
    const video = await prisma.video.create({
      data: {
        originalName: file.name,
        storedName,
        storagePath: path.posix.join("videos", storedName),
        mimeType: detectMimeType(destPath),
        sizeBytes: bytesWritten,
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
  } catch (err) {
    fs.rmSync(destPath, { force: true });
    const code = typeof err === "object" && err && "code" in err ? String(err.code) : "";
    if (code === "P2002") {
      return NextResponse.json(
        { error: "An identical video (same SHA-256) already exists in Library." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Failed to register uploaded video." }, { status: 500 });
  }
}
