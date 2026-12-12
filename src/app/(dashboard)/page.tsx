import Link from "next/link";
import {
  ArrowUpRight,
  ExternalLink,
  Film,
  FolderSync,
  Send,
} from "lucide-react";
import { KpiSparkline } from "@/components/kpi-sparkline";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { countUnimportedHubzProjects } from "@/features/hubz-importer/scanner";
import { prisma } from "@/lib/prisma";
import {
  formatDurationMs,
  formatJakartaDateTime,
  resolveEffectiveCalendarDate,
  utcToJakartaLocalInput,
} from "@/lib/time";
import { resolveVideoDisplayTitle } from "@/lib/video-title";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    videoCount,
    scheduledCount,
    actionRequiredCount,
    publishedCount,
    upcomingJobs,
    recentPublishedJobs,
    recentVideos,
    publishedPlatformCounts,
    recent24hPlatformCounts,
    unimportedCount,
    connectedAccounts,
    videoTimestamps,
    publishedJobsWindow,
  ] = await Promise.all([
    prisma.video.count(),
    prisma.publishJob.count({
      where: {
        status: { in: ["SCHEDULED", "READY", "PROCESSING", "RETRY_WAIT", "PLATFORM_SCHEDULED"] },
      },
    }),
    prisma.publishJob.count({ where: { status: "ACTION_REQUIRED" } }),
    prisma.publishJob.count({ where: { status: "PUBLISHED" } }),
    prisma.publishJob.findMany({
      where: {
        status: {
          in: [
            "SCHEDULED",
            "READY",
            "PROCESSING",
            "RETRY_WAIT",
            "PLATFORM_SCHEDULED",
            "ACTION_REQUIRED",
          ],
        },
      },
      orderBy: { scheduledAtUtc: "asc" },
      take: 8,
      include: {
        video: {
          select: {
            originalName: true,
            sourceProjectSlug: true,
            importedKitJson: true,
            thumbnail9x16Path: true,
            thumbnail16x9Path: true,
            durationMs: true,
            width: true,
            height: true,
          },
        },
      },
    }),
    prisma.publishJob.findMany({
      where: { status: { in: ["PUBLISHED", "FAILED"] } },
      orderBy: { scheduledAtUtc: "desc" },
      take: 8,
      include: {
        video: {
          select: {
            originalName: true,
            sourceProjectSlug: true,
            importedKitJson: true,
            thumbnail9x16Path: true,
            thumbnail16x9Path: true,
            durationMs: true,
            width: true,
            height: true,
          },
        },
      },
    }),
    prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      take: 4,
      include: { _count: { select: { jobs: true } } },
    }),
    prisma.publishJob.groupBy({
      by: ["platform"],
      where: { status: "PUBLISHED" },
      _count: { _all: true },
    }),
    prisma.publishJob.groupBy({
      by: ["platform"],
      where: { status: "PUBLISHED", updatedAt: { gte: oneDayAgo } },
      _count: { _all: true },
    }),
    countUnimportedHubzProjects(),
    prisma.connectedAccount.findMany({
      where: { status: "CONNECTED" },
      select: { platform: true, displayName: true, scopes: true },
    }),
    prisma.video.findMany({
      where: { createdAt: { gte: thirtyDaysAgo } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.publishJob.findMany({
      where: {
        status: "PUBLISHED",
        OR: [{ scheduledAtUtc: { gte: thirtyDaysAgo } }, { updatedAt: { gte: thirtyDaysAgo } }],
      },
      select: { status: true, scheduledAtUtc: true, updatedAt: true },
    }),
  ]);

  const showingUpcoming = upcomingJobs.length > 0;
  const dispatchRows = showingUpcoming ? upcomingJobs : recentPublishedJobs;
  const publishedByPlatform = new Map(
    publishedPlatformCounts.map((row) => [row.platform, row._count._all])
  );
  const last24hByPlatform = new Map(
    recent24hPlatformCounts.map((row) => [row.platform, row._count._all])
  );
  const accountByPlatform = new Map<string, { displayName: string; scopes: string }>();
  for (const acc of connectedAccounts) {
    if (!accountByPlatform.has(acc.platform)) {
      accountByPlatform.set(acc.platform, { displayName: acc.displayName, scopes: acc.scopes });
    }
  }

  function buildDailyCumulativeSpark(dates: Date[]): number[] {
    if (dates.length === 0) return [0, 0];
    const buckets = new Map<string, number>();
    for (const d of dates) {
      const key = utcToJakartaLocalInput(d).slice(0, 10);
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    const sorted = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    let running = 0;
    const series = sorted.map(([, count]) => {
      running += count;
      return running;
    });
    return series.length === 1 ? [0, series[0]] : series.slice(-10);
  }

  const librarySpark = buildDailyCumulativeSpark(videoTimestamps.map((v) => v.createdAt));
  const publishedSpark = buildDailyCumulativeSpark(
    publishedJobsWindow.map((j) =>
      resolveEffectiveCalendarDate({
        status: j.status,
        scheduledAtUtc: j.scheduledAtUtc,
        updatedAt: j.updatedAt,
      })
    )
  );

  const metrics = [
    {
      label: "Videos in library",
      href: "/library",
      value: videoCount,
      badge: unimportedCount > 0 ? `+${unimportedCount} new` : "Synced",
      badgeClass: unimportedCount > 0 ? "pill-warning" : "pill-success",
      detail: unimportedCount > 0 ? "Ready to import" : "Synced with hubz-video",
      spark: librarySpark,
      sparkFill: "var(--chart-5)",
    },
    {
      label: "Active schedule",
      href: "/queue",
      value: scheduledCount,
      badge: scheduledCount > 0 ? "Queued" : "Clear",
      badgeClass: scheduledCount > 0 ? "pill-info" : "pill-neutral",
      detail: "Native & local worker",
      spark: null,
      sparkFill: "var(--chart-1)",
    },
    {
      label: "Action required",
      href: "/queue?filter=ACTION_REQUIRED",
      value: actionRequiredCount,
      badge: actionRequiredCount > 0 ? "Attention" : "All clear",
      badgeClass: actionRequiredCount > 0 ? "pill-error" : "pill-success",
      detail: "Manual / assisted tasks",
      spark: null,
      sparkFill: "var(--chart-3)",
    },
    {
      label: "Published",
      href: "/history",
      value: publishedCount,
      badge: `${publishedPlatformCounts.length} ${publishedPlatformCounts.length === 1 ? "channel" : "channels"}`,
      badgeClass: "pill-success",
      detail: "Completed dispatches",
      spark: publishedSpark,
      sparkFill: "var(--chart-4)",
    },
  ];

  const ytAccount = accountByPlatform.get("YOUTUBE");
  const fbAccount = accountByPlatform.get("FACEBOOK");
  const igAccount = accountByPlatform.get("INSTAGRAM");
  const ttAccount = accountByPlatform.get("TIKTOK");

  const channels = [
    {
      platform: "YOUTUBE",
      connected: Boolean(ytAccount),
      spec: ytAccount ? ytAccount.displayName : "Not connected",
      quota: `${last24hByPlatform.get("YOUTUBE") ?? 0} / 100 (24h)`,
      limit: "Shorts <= 180s or landscape standard Video with custom thumbnails",
      jobCount: publishedByPlatform.get("YOUTUBE") ?? 0,
    },
    {
      platform: "FACEBOOK",
      connected: Boolean(fbAccount),
      spec: fbAccount ? fbAccount.displayName : "Not connected",
      quota: `${last24hByPlatform.get("FACEBOOK") ?? 0} / 30 (24h)`,
      limit: "Reels up to 90s; longer videos post as Page Video with custom cover",
      jobCount: publishedByPlatform.get("FACEBOOK") ?? 0,
    },
    {
      platform: "INSTAGRAM",
      connected: Boolean(igAccount),
      spec: igAccount ? igAccount.displayName : "Not connected",
      quota: `${last24hByPlatform.get("INSTAGRAM") ?? 0} / 100 (24h)`,
      limit: "Short-form Reels up to 180s dispatched by local worker",
      jobCount: publishedByPlatform.get("INSTAGRAM") ?? 0,
    },
    {
      platform: "TIKTOK",
      connected: Boolean(ttAccount),
      spec: ttAccount
        ? ttAccount.scopes.includes("video.publish")
          ? `${ttAccount.displayName} (Direct Post)`
          : `${ttAccount.displayName} (Inbox Drafts)`
        : "Assisted workflow",
      quota: ttAccount ? `${last24hByPlatform.get("TIKTOK") ?? 0} today` : "Manual copy",
      limit: ttAccount
        ? ttAccount.scopes.includes("video.publish")
          ? "Direct Post & Inbox Drafts ready for short-form <= 180s"
          : "Inbox Drafts ready (finish posting in TikTok app)"
        : "1-click copy caption and cover in Queue",
      jobCount: publishedByPlatform.get("TIKTOK") ?? 0,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Studio overview
          </h1>
          <p className="text-sm text-muted-foreground">
            Track imported short-form and long-form videos, publish schedules, and channel status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="neutral"
            nativeButton={false}
            render={<Link href="/library" />}
          >
            <FolderSync className="size-4" aria-hidden="true" />
            <span>
              {unimportedCount > 0
                ? `Import ${unimportedCount} new projects`
                : "Open library"}
            </span>
          </Button>
          <Button
            variant="default"
            nativeButton={false}
            render={<Link href="/compose" />}
          >
            <Send className="size-4" aria-hidden="true" />
            <span>Batch compose</span>
          </Button>
        </div>
      </div>

      {/* Bold Neobrutalism KPI Tiles */}
      <section aria-label="Publishing metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((m, idx) => (
          <div
            key={m.label}
            className={`neo-card neo-enter neo-delay-${idx + 1} p-5 flex flex-col justify-between gap-4`}
          >
            <div className="flex items-center justify-between gap-2">
              <Link
                href={m.href}
                className="text-xs font-heading font-bold text-foreground underline-offset-4 hover:underline"
              >
                {m.label}
              </Link>
              <span
                className={`${m.badgeClass} inline-flex items-center gap-0.5 rounded-base px-2 py-0.5 text-xs font-bold whitespace-nowrap`}
              >
                {m.badge}
              </span>
            </div>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <Link
                  href={m.href}
                  className="tabular-num block font-heading text-4xl font-bold leading-none text-foreground hover:opacity-80"
                >
                  {m.value}
                </Link>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="leading-snug">{m.detail}</span>
                  {m.label === "Published" && publishedCount > 0 && (
                    <Link
                      href="/analytics"
                      className="inline-flex items-center gap-0.5 font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75 whitespace-nowrap"
                    >
                      <span>Analytics</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>
              {m.spark && (
                <KpiSparkline
                  values={m.spark}
                  fillVar={m.sparkFill}
                  label={`${m.label} 30-day trend`}
                />
              )}
            </div>
          </div>
        ))}
      </section>

      {/* Main Split: Dispatch Table + Channel Limits */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.72fr)_minmax(0,0.78fr)]">
        <section className="space-y-4 min-w-0">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              {showingUpcoming ? "Upcoming schedule" : "Recent dispatches"}
            </h2>
            <Link
              href={showingUpcoming ? "/queue" : "/history"}
              className="inline-flex min-h-8 items-center text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
            >
              {showingUpcoming ? "View full queue" : "View full history"}
            </Link>
          </div>

          <div className="neo-card overflow-x-auto">
            {dispatchRows.length === 0 ? (
              <div className="flex flex-col items-start justify-between gap-4 p-7 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-foreground">
                    No scheduled jobs yet
                  </h3>
                  <p className="text-xs text-muted-foreground max-w-[46ch]">
                    {unimportedCount > 0
                      ? `${unimportedCount} generated video projects are waiting in your local folders. Import them in Library, then schedule together in Batch compose.`
                      : "Select imported videos from Library and schedule across all platforms in Batch compose."}
                  </p>
                </div>
                <Button
                  size="sm"
                  nativeButton={false}
                  render={<Link href={unimportedCount > 0 ? "/library" : "/compose"} />}
                >
                  {unimportedCount > 0 ? "Open library" : "Open batch compose"}
                </Button>
              </div>
            ) : (
              <Table className="border-0">
                <TableHeader>
                  <TableRow className="table-head-wash">
                    <TableHead className="px-3 font-heading font-bold text-foreground">
                      Video
                    </TableHead>
                    <TableHead className="px-2.5 font-heading font-bold text-foreground">
                      Platform
                    </TableHead>
                    <TableHead className="px-2.5 font-heading font-bold text-foreground whitespace-nowrap">
                      {showingUpcoming ? "Publish time" : "Dispatched"}
                    </TableHead>
                    <TableHead className="px-3 font-heading font-bold text-foreground">
                      Status
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dispatchRows.map((job) => {
                    const displayTitle = resolveVideoDisplayTitle({
                      jobTitle: job.title,
                      metadataJson: job.video.importedKitJson,
                      sourceProjectSlug: job.video.sourceProjectSlug,
                      originalName: job.video.originalName,
                    });
                    const isLandscape =
                      job.video.width != null &&
                      job.video.height != null &&
                      job.video.width > job.video.height;
                    const thumbPath = isLandscape
                      ? job.video.thumbnail16x9Path || job.video.thumbnail9x16Path
                      : job.video.thumbnail9x16Path || job.video.thumbnail16x9Path;
                    const effectiveDate = resolveEffectiveCalendarDate({
                      status: job.status,
                      scheduledAtUtc: job.scheduledAtUtc,
                      updatedAt: job.updatedAt,
                    });
                    const rowHref = showingUpcoming
                      ? "/queue"
                      : job.status === "FAILED"
                        ? "/history?status=FAILED"
                        : "/history";

                    return (
                      <TableRow key={job.id} className="row-interactive bg-secondary-background">
                        <TableCell className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={
                                isLandscape
                                  ? "media-frame h-9 w-16 shrink-0 rounded-base border-2 border-border"
                                  : "media-frame h-10 w-6 shrink-0 rounded-base border-2 border-border"
                              }
                            >
                              {thumbPath ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={`/api/media/stream/${thumbPath}`}
                                  alt=""
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full items-center justify-center">
                                  <Film className="size-3.5 text-muted-foreground" aria-hidden="true" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0">
                              <Link
                                href={rowHref}
                                title={displayTitle}
                                className="block truncate text-sm font-bold text-foreground underline-offset-4 hover:underline max-w-[200px]"
                              >
                                {displayTitle}
                              </Link>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className="tabular-num font-mono">
                                  {formatDurationMs(job.video.durationMs)}
                                </span>
                                {job.publishedUrl && (
                                  <a
                                    href={job.publishedUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 font-bold text-foreground underline decoration-1 underline-offset-2 hover:opacity-75"
                                  >
                                    <span>Open</span>
                                    <ExternalLink className="size-2.5" aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="px-2.5 py-2.5">
                          <PlatformBadge platform={job.platform} durationMs={job.video.durationMs} />
                        </TableCell>
                        <TableCell className="tabular-num px-2.5 py-2.5 text-xs font-bold text-foreground whitespace-nowrap">
                          {formatJakartaDateTime(
                            showingUpcoming ? job.scheduledAtUtc : effectiveDate
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2.5">
                          <PublishStatusBadge status={job.status} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>

          {/* Recent Imported Videos */}
          {recentVideos.length > 0 && (
            <div className="pt-2 space-y-3">
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-bold tracking-tight text-foreground">
                  Recent library videos
                </h2>
                <Link
                  href="/library"
                  className="inline-flex min-h-8 items-center text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
                >
                  Browse all ({videoCount})
                </Link>
              </div>
              <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-4">
                {recentVideos.map((v) => {
                  const isLandscape =
                    v.width != null && v.height != null && v.width > v.height;
                  const thumb = isLandscape
                    ? v.thumbnail16x9Path || v.thumbnail9x16Path
                    : v.thumbnail9x16Path || v.thumbnail16x9Path;
                  const cardTitle = resolveVideoDisplayTitle({
                    metadataJson: v.importedKitJson,
                    sourceProjectSlug: v.sourceProjectSlug,
                    originalName: v.originalName,
                  });
                  return (
                    <Link
                      key={v.id}
                      href={`/compose?videos=${v.id}`}
                      className="neo-card overflow-hidden transition-transform duration-150 hover:translate-x-boxShadowX hover:translate-y-boxShadowY hover:shadow-none motion-reduce:transition-none motion-reduce:hover:translate-x-0 motion-reduce:hover:translate-y-0"
                    >
                      <div className="media-frame aspect-[9/14] w-full border-b-2 border-border bg-background">
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media/stream/${thumb}`}
                            alt=""
                            loading="lazy"
                            className={
                              isLandscape
                                ? "h-full w-full object-contain"
                                : "h-full w-full object-cover"
                            }
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center">
                            <Film className="size-6 text-muted-foreground" aria-hidden="true" />
                          </div>
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <div title={cardTitle} className="truncate text-xs font-bold text-foreground">
                          {cardTitle}
                        </div>
                        <div className="tabular-num flex items-center justify-between text-xs text-muted-foreground">
                          <span>{formatDurationMs(v.durationMs)}</span>
                          <span>{v._count.jobs} jobs</span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right: Channel Status & Limits */}
        <aside className="space-y-4 min-w-0">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Channel status
            </h2>
            <Link
              href="/accounts"
              className="inline-flex min-h-8 items-center text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
            >
              Manage accounts
            </Link>
          </div>

          <div className="neo-card divide-y-2 divide-border">
            {channels.map((ch) => (
              <div key={ch.platform} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <PlatformBadge platform={ch.platform} />
                  <span className="tabular-num font-mono text-xs font-bold text-foreground">
                    {ch.quota}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span
                    className={
                      ch.connected
                        ? "truncate font-bold text-foreground"
                        : "truncate font-medium text-muted-foreground"
                    }
                  >
                    {ch.spec}
                  </span>
                  <span className="tabular-num shrink-0 font-sans">
                    {ch.jobCount} live
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{ch.limit}</p>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
