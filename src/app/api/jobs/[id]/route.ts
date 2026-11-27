import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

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
  publishedUrl: z.string().url().nullable().optional(),
  scheduledAtUtc: z.string().datetime().optional(),
  caption: z.string().min(1).optional(),
  title: z.string().nullable().optional(),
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

  const existing = await prisma.publishJob.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }

  const nextStatus =
    parsed.data.status === "SCHEDULED" &&
    (existing.platform === "YOUTUBE" || existing.platform === "FACEBOOK")
      ? "READY"
      : parsed.data.status;

  const updated = await prisma.publishJob.update({
    where: { id },
    data: {
      ...(nextStatus ? { status: nextStatus } : {}),
      ...(parsed.data.publishedUrl !== undefined
        ? { publishedUrl: parsed.data.publishedUrl }
        : {}),
      ...(parsed.data.scheduledAtUtc
        ? { scheduledAtUtc: new Date(parsed.data.scheduledAtUtc) }
        : {}),
      ...(parsed.data.caption ? { caption: parsed.data.caption } : {}),
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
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
  await prisma.publishJob.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
