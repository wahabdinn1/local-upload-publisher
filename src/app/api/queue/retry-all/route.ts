import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const retryable = await prisma.publishJob.findMany({
    where: { status: { in: ["FAILED", "RETRY_WAIT"] } },
    select: { id: true, platform: true },
  });

  if (retryable.length === 0) {
    return NextResponse.json({ ok: true, count: 0 });
  }

  await prisma.$transaction(
    retryable.map((job) => {
      const nextStatus =
        job.platform === "YOUTUBE" || job.platform === "FACEBOOK" ? "READY" : "SCHEDULED";
      return prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: nextStatus,
          attemptCount: 0,
          nextRetryAt: null,
          lockedAt: null,
          lockedUntil: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });
    })
  );

  return NextResponse.json({ ok: true, count: retryable.length });
}
