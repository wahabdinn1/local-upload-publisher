import { prisma } from "@/lib/prisma";
import { CalendarClient } from "@/features/calendar/calendar-client";
import { resolveEffectiveCalendarDate } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const jobs = await prisma.publishJob.findMany({
    where: { status: { not: "CANCELLED" } },
    orderBy: { scheduledAtUtc: "asc" },
    include: {
      video: { select: { sourceProjectSlug: true, originalName: true } },
    },
  });

  const serialized = jobs
    .map((j) => {
      const effectiveDate = resolveEffectiveCalendarDate({
        status: j.status,
        scheduledAtUtc: j.scheduledAtUtc,
        updatedAt: j.updatedAt,
      });
      return {
        id: j.id,
        platform: j.platform,
        status: j.status,
        title: j.title || j.video.sourceProjectSlug || j.video.originalName,
        scheduledAtUtc: effectiveDate.toISOString(),
      };
    })
    .sort((a, b) => a.scheduledAtUtc.localeCompare(b.scheduledAtUtc));

  return <CalendarClient jobs={serialized} />;
}
