import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PLATFORMS } from "@/server/platforms/types";
import { validateForPlatform } from "@/server/publishing/validation";

const jobItemSchema = z.object({
  videoId: z.string().min(1),
  platform: z.enum(PLATFORMS),
  accountId: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  caption: z.string().min(1),
  hashtags: z.string().nullable().optional(),
  attributionText: z.string().nullable().optional(),
  pinnedComment: z.string().nullable().optional(),
  privacy: z.enum(["PUBLIC", "UNLISTED", "PRIVATE"]).default("PUBLIC"),
  platformOptions: z.record(z.string(), z.unknown()).default({}),
  scheduledAtUtc: z.string().datetime(),
  timezone: z.string().default("Asia/Jakarta"),
});

const createBatchSchema = z.object({
  jobs: z.array(jobItemSchema).min(1).max(100),
});

export async function GET(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const platform = searchParams.get("platform");

  const jobs = await prisma.publishJob.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(platform ? { platform } : {}),
    },
    orderBy: { scheduledAtUtc: "asc" },
    include: {
      video: {
        select: {
          id: true,
          sourceProjectSlug: true,
          originalName: true,
          storagePath: true,
          thumbnail9x16Path: true,
          thumbnail16x9Path: true,
          durationMs: true,
        },
      },
      account: {
        select: { id: true, displayName: true, platform: true, status: true },
      },
      attempts: {
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });

  return NextResponse.json({ jobs });
}

export async function POST(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const parsed = createBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid schedule payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const videoIds = Array.from(new Set(parsed.data.jobs.map((j) => j.videoId)));
  const [videos, existingPublished] = await Promise.all([
    prisma.video.findMany({
      where: { id: { in: videoIds } },
    }),
    prisma.publishJob.findMany({
      where: {
        videoId: { in: videoIds },
        status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED"] },
      },
      select: { videoId: true, platform: true, status: true },
    }),
  ]);
  const videoMap = new Map(videos.map((v) => [v.id, v]));
  const publishedKeySet = new Set(
    existingPublished.map((j) => `${j.videoId}:${j.platform}`)
  );

  const validationErrors: Array<{ index: number; platform: string; message: string }> = [];

  for (let i = 0; i < parsed.data.jobs.length; i++) {
    const item = parsed.data.jobs[i];
    const video = videoMap.get(item.videoId);
    if (!video) {
      validationErrors.push({
        index: i,
        platform: item.platform,
        message: "Video not found.",
      });
      continue;
    }

    if (publishedKeySet.has(`${item.videoId}:${item.platform}`)) {
      validationErrors.push({
        index: i,
        platform: item.platform,
        message: `${video.sourceProjectSlug ?? video.originalName}: Already published or platform-scheduled on ${item.platform}.`,
      });
      continue;
    }

    const issues = validateForPlatform({
      platform: item.platform,
      durationMs: video.durationMs,
      width: video.width,
      height: video.height,
      title: item.title,
      caption: item.caption,
      attributionText: item.attributionText,
      scheduledAt: new Date(item.scheduledAtUtc),
      platformOptions: item.platformOptions,
    });

    for (const err of issues.filter((x) => x.level === "error")) {
      validationErrors.push({
        index: i,
        platform: item.platform,
        message: `${video.sourceProjectSlug ?? video.originalName}: ${err.message}`,
      });
    }
  }

  if (validationErrors.length > 0) {
    return NextResponse.json(
      { error: "Platform validation failed.", validationErrors },
      { status: 422 }
    );
  }

  const batchId = parsed.data.jobs.length > 1 ? crypto.randomUUID() : null;
  const nowMs = Date.now();
  const created = await prisma.$transaction(
    parsed.data.jobs.map((item) => {
      const scheduledMs = new Date(item.scheduledAtUtc).getTime();
      const leadMs = scheduledMs - nowMs;
      // YouTube supports native publishAt for any slot; Facebook supports native scheduled_publish_time >= 10m ahead or immediate publish
      const fbCanRunImmediately =
        item.platform === "FACEBOOK" &&
        Boolean(item.accountId) &&
        (leadMs <= 2 * 60 * 1000 || leadMs >= 10 * 60 * 1000);
      const initialStatus =
        item.platform === "TIKTOK"
          ? "ACTION_REQUIRED"
          : (item.platform === "YOUTUBE" && item.accountId) || fbCanRunImmediately
            ? "READY"
            : "SCHEDULED";

      return prisma.publishJob.create({
        data: {
          batchId,
          videoId: item.videoId,
          accountId: item.accountId ?? null,
          platform: item.platform,
          title: item.title ?? null,
          caption: item.caption,
          hashtags: item.hashtags ?? null,
          attributionText: item.attributionText ?? null,
          pinnedComment: item.pinnedComment ?? null,
          privacy: item.privacy,
          platformOptionsJson: JSON.stringify(item.platformOptions),
          scheduledAtUtc: new Date(item.scheduledAtUtc),
          timezone: item.timezone,
          status: initialStatus,
        },
      });
    })
  );

  return NextResponse.json({ batchId, count: created.length, jobs: created }, { status: 201 });
}
