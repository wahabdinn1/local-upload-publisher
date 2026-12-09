import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { PLATFORMS } from "@/server/platforms/types";
import { resolveQueuedJobStatus, validateForPlatform } from "@/server/publishing/validation";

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
  const rawLimit = Number(searchParams.get("limit"));
  const take =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 200;

  const jobs = await prisma.publishJob.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(platform ? { platform } : {}),
    },
    orderBy: { scheduledAtUtc: "asc" },
    take,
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
  const batchId = parsed.data.jobs.length > 1 ? crypto.randomUUID() : null;
  const nowMs = Date.now();

  const txResult = await prisma.$transaction(async (tx) => {
    const [videos, existingActiveOrPublished] = await Promise.all([
      tx.video.findMany({
        where: { id: { in: videoIds } },
      }),
      tx.publishJob.findMany({
        where: {
          videoId: { in: videoIds },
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
        select: { videoId: true, platform: true, status: true },
      }),
    ]);
    const videoMap = new Map(videos.map((v) => [v.id, v]));
    const existingKeyStatus = new Map(
      existingActiveOrPublished.map((j) => [`${j.videoId}:${j.platform}`, j.status])
    );
    const seenInBatch = new Set<string>();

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

      const pairKey = `${item.videoId}:${item.platform}`;
      const existingStatus = existingKeyStatus.get(pairKey);
      if (existingStatus) {
        validationErrors.push({
          index: i,
          platform: item.platform,
          message:
            existingStatus === "PUBLISHED" || existingStatus === "PLATFORM_SCHEDULED"
              ? `${video.sourceProjectSlug ?? video.originalName}: Already published or platform-scheduled on ${item.platform}.`
              : `${video.sourceProjectSlug ?? video.originalName}: Already queued (${existingStatus}) on ${item.platform}.`,
        });
        continue;
      }

      if (seenInBatch.has(pairKey)) {
        validationErrors.push({
          index: i,
          platform: item.platform,
          message: `${video.sourceProjectSlug ?? video.originalName}: Duplicate ${item.platform} job in the same batch.`,
        });
        continue;
      }
      seenInBatch.add(pairKey);

      if (
        typeof item.platformOptions.thumbnailPath === "string" &&
        item.platformOptions.thumbnailPath.trim()
      ) {
        const allowedThumb = resolveAllowedThumbnailRelPath(
          video,
          item.platformOptions.thumbnailPath
        );
        if (!allowedThumb) {
          validationErrors.push({
            index: i,
            platform: item.platform,
            message: `${video.sourceProjectSlug ?? video.originalName}: Selected thumbnail does not belong to this video.`,
          });
          continue;
        }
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
      return { ok: false as const, validationErrors };
    }

    const created = [];
    for (const item of parsed.data.jobs) {
      const scheduledAt = new Date(item.scheduledAtUtc);
      const initialStatus = resolveQueuedJobStatus({
        platform: item.platform,
        accountId: item.accountId,
        scheduledAt,
        nowMs,
      });

      created.push(
        await tx.publishJob.create({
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
            scheduledAtUtc: scheduledAt,
            timezone: item.timezone,
            status: initialStatus,
          },
        })
      );
    }

    return { ok: true as const, created };
  });

  if (!txResult.ok) {
    return NextResponse.json(
      { error: "Platform validation failed.", validationErrors: txResult.validationErrors },
      { status: 422 }
    );
  }

  return NextResponse.json(
    { batchId, count: txResult.created.length, jobs: txResult.created },
    { status: 201 }
  );
}
