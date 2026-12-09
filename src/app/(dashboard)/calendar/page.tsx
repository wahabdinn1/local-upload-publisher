import { CalendarClient } from "@/features/calendar/calendar-client";
import { prisma } from "@/lib/prisma";
import { resolveEffectiveCalendarDate, utcToJakartaLocalInput } from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const now = new Date();
  const windowStart = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
  const todayWibKey = utcToJakartaLocalInput(now).slice(0, 10);

  const jobs = await prisma.publishJob.findMany({
    where: {
      status: { not: "CANCELLED" },
      OR: [
        { status: { not: "PUBLISHED" } },
        { scheduledAtUtc: { gte: windowStart } },
        { updatedAt: { gte: windowStart } },
      ],
    },
    orderBy: { scheduledAtUtc: "asc" },
    take: 400,
    include: {
      video: {
        select: {
          sourceProjectSlug: true,
          originalName: true,
          importedKitJson: true,
          durationMs: true,
        },
      },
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
        videoId: j.videoId,
        platform: j.platform,
        status: j.status,
        title: resolveVideoDisplayTitle({
          jobTitle: j.title,
          metadataJson: j.video.importedKitJson,
          sourceProjectSlug: j.video.sourceProjectSlug,
          originalName: j.video.originalName,
        }),
        rawTitle: j.title,
        caption: j.caption,
        durationMs: j.video.durationMs,
        publishedUrl: j.publishedUrl,
        scheduledAtUtc: effectiveDate.toISOString(),
      };
    })
    .sort((a, b) => a.scheduledAtUtc.localeCompare(b.scheduledAtUtc));

  return <CalendarClient jobs={serialized} initialTodayKey={todayWibKey} />;
}
