import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import { sanitizeYouTubeTags } from "@/lib/youtube-tags";
import { rescheduleFacebookScheduledVideo } from "@/server/platforms/facebook";
import type { Platform } from "@/server/platforms/types";
import { resolveQueuedJobStatus, validateForPlatform } from "@/server/publishing/validation";

const httpUrlSchema = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "URL must start with http:// or https://");

const patchJobSchema = z.object({
  status: z
    .enum([
      "DRAFT",
      "SCHEDULED",
      "READY",
      "PUBLISHED",
      "PLATFORM_SCHEDULED",
      "ACTION_REQUIRED",
      "CANCELLED",
    ])
    .optional(),
  publishedUrl: httpUrlSchema.nullable().optional(),
  scheduledAtUtc: z.string().datetime().optional(),
  caption: z.string().min(1).optional(),
  title: z.string().nullable().optional(),
  pinnedComment: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  thumbnailPath: z.string().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = patchJobSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await prisma.publishJob.findUnique({
    where: { id },
    include: {
      video: {
        select: {
          durationMs: true,
          width: true,
          height: true,
          thumbnail16x9Path: true,
          thumbnail9x16Path: true,
          importedKitJson: true,
        },
      },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  if (existing.status === "PROCESSING") {
    return NextResponse.json(
      { error: "Cannot modify a job while it is actively uploading." },
      { status: 409 }
    );
  }

  // Platform-scheduled jobs live on the platform: a DB-only reschedule would
  // be reverted within minutes by the reconcile pullback. YouTube time
  // changes must happen in YouTube Studio (videos.update requires the
  // restricted youtube.force-ssl scope); Facebook can be moved remotely.
  const wantedSchedule = parsed.data.scheduledAtUtc
    ? new Date(parsed.data.scheduledAtUtc)
    : null;
  const scheduleChanged =
    wantedSchedule !== null &&
    wantedSchedule.getTime() !== existing.scheduledAtUtc.getTime();
  if (scheduleChanged && existing.status === "PLATFORM_SCHEDULED") {
    if (existing.platform === "YOUTUBE") {
      return NextResponse.json(
        {
          error:
            "This video is scheduled on YouTube. Change its publish time in YouTube Studio — the queue pulls the new time back automatically within minutes.",
        },
        { status: 409 }
      );
    }
    if (existing.platform === "FACEBOOK") {
      if (!existing.remotePostId || !existing.accountId) {
        return NextResponse.json(
          {
            error:
              "This Facebook job has no remote video to reschedule. Change its publish time in Meta Business Suite.",
          },
          { status: 409 }
        );
      }
      const moved = await rescheduleFacebookScheduledVideo({
        accountId: existing.accountId,
        remotePostId: existing.remotePostId,
        scheduledAtUtc: wantedSchedule,
      }).catch(() => false);
      if (!moved) {
        return NextResponse.json(
          {
            error:
              "Failed to move the scheduled time on Facebook. Change it in Meta Business Suite, or try again.",
          },
          { status: 502 }
        );
      }
    }
  }

  const effectiveScheduledAt = parsed.data.scheduledAtUtc
    ? new Date(parsed.data.scheduledAtUtc)
    : existing.scheduledAtUtc;

  const isEditingCopy =
    parsed.data.title !== undefined ||
    parsed.data.caption !== undefined ||
    parsed.data.pinnedComment !== undefined ||
    parsed.data.tags !== undefined ||
    parsed.data.thumbnailPath !== undefined;

  const platformOptions =
    safeJsonParse<Record<string, unknown>>(existing.platformOptionsJson) ?? {};
  let nextPlatformOptionsJson: string | undefined;

  if (parsed.data.thumbnailPath !== undefined) {
    if (parsed.data.thumbnailPath === null || parsed.data.thumbnailPath.trim() === "") {
      delete platformOptions.thumbnailPath;
    } else {
      const validated = resolveAllowedThumbnailRelPath(existing.video, parsed.data.thumbnailPath);
      if (!validated) {
        return NextResponse.json(
          { error: "Selected thumbnail does not belong to this video." },
          { status: 400 }
        );
      }
      platformOptions.thumbnailPath = validated;
    }
  }

  if (parsed.data.tags !== undefined && existing.platform === "YOUTUBE") {
    platformOptions.tags = sanitizeYouTubeTags(parsed.data.tags);
  }

  if (isEditingCopy) {
    const nextTitle = parsed.data.title !== undefined ? parsed.data.title : existing.title;
    const nextCaption = parsed.data.caption !== undefined ? parsed.data.caption : existing.caption;
    const errors = validateForPlatform({
      platform: existing.platform as Platform,
      durationMs: existing.video.durationMs,
      width: existing.video.width,
      height: existing.video.height,
      title: nextTitle,
      caption: nextCaption,
      attributionText: existing.attributionText,
      scheduledAt: effectiveScheduledAt,
      platformOptions,
    }).filter((i) => i.level === "error");
    if (errors.length > 0) {
      return NextResponse.json(
        { error: errors[0].message, validationErrors: errors },
        { status: 422 }
      );
    }
    platformOptions.metadataUpdatedAt = new Date().toISOString();
    nextPlatformOptionsJson = JSON.stringify(platformOptions);
  }

  const nextStatus =
    parsed.data.status === "SCHEDULED" || parsed.data.status === "READY"
      ? resolveQueuedJobStatus({
          platform: existing.platform as Platform,
          accountId: existing.accountId,
          scheduledAt: effectiveScheduledAt,
        })
      : parsed.data.status;

  const updated = await prisma.publishJob.update({
    where: { id },
    data: {
      ...(nextStatus ? { status: nextStatus } : {}),
      ...(parsed.data.publishedUrl !== undefined
        ? { publishedUrl: parsed.data.publishedUrl }
        : {}),
      ...(parsed.data.scheduledAtUtc ? { scheduledAtUtc: effectiveScheduledAt } : {}),
      ...(parsed.data.caption ? { caption: parsed.data.caption } : {}),
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
      ...(parsed.data.pinnedComment !== undefined
        ? { pinnedComment: parsed.data.pinnedComment }
        : {}),
      ...(nextPlatformOptionsJson !== undefined
        ? { platformOptionsJson: nextPlatformOptionsJson }
        : {}),
      ...(nextStatus === "SCHEDULED" || nextStatus === "READY"
        ? {
            attemptCount: 0,
            lastErrorCode: null,
            lastErrorMessage: null,
            nextRetryAt: null,
            lockedAt: null,
            lockedUntil: null,
          }
        : {}),
    },
  });

  return NextResponse.json({ job: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const existing = await prisma.publishJob.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (existing?.status === "PROCESSING") {
    return NextResponse.json(
      { error: "Cannot delete a job while it is actively uploading." },
      { status: 409 }
    );
  }
  await prisma.publishJob.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
