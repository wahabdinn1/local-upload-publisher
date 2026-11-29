import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Platform } from "@/server/platforms/types";
import { resolveQueuedJobStatus } from "@/server/publishing/validation";

export async function POST() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const retryable = await prisma.publishJob.findMany({
    where: { status: { in: ["FAILED", "RETRY_WAIT"] } },
    select: { id: true, platform: true, accountId: true, scheduledAtUtc: true },
  });

  if (retryable.length === 0) {
    return NextResponse.json({ ok: true, count: 0, updates: [] });
  }

  const nowMs = Date.now();
  const updates = retryable.map((job) => ({
    id: job.id,
    status: resolveQueuedJobStatus({
      platform: job.platform as Platform,
      accountId: job.accountId,
      scheduledAt: job.scheduledAtUtc,
      nowMs,
    }),
  }));

  await prisma.$transaction(
    updates.map((u) =>
      prisma.publishJob.update({
        where: { id: u.id },
        data: {
          status: u.status,
          attemptCount: 0,
          nextRetryAt: null,
          lockedAt: null,
          lockedUntil: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      })
    )
  );

  return NextResponse.json({ ok: true, count: updates.length, updates });
}
