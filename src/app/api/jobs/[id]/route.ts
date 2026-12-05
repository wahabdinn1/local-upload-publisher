import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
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
      video: { select: { durationMs: true, width: true, height: true } },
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

  const effectiveScheduledAt = parsed.data.scheduledAtUtc
    ? new Date(parsed.data.scheduledAtUtc)
    : existing.scheduledAtUtc;

  const isEditingCopy =
    parsed.data.title !== undefined ||
    parsed.data.caption !== undefined ||
    parsed.data.pinnedComment !== undefined;
  if (isEditingCopy) {
    const nextTitle = parsed.data.title !== undefined ? parsed.data.title : existing.title;
    const nextCaption = parsed.data.caption !== undefined ? parsed.data.caption : existing.caption;
    const platformOptions =
      safeJsonParse<Record<string, unknown>>(existing.platformOptionsJson) ?? {};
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
