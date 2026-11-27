import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Film,
  FolderSync,
  Send,
} from "lucide-react";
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
import { scanHubzProjects } from "@/features/hubz-importer/scanner";
import { prisma } from "@/lib/prisma";
import { formatDurationMs, formatJakartaDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [
    videoCount,
    scheduledCount,
    actionRequiredCount,
    publishedCount,
    upcomingJobs,
    recentVideos,
    platformCounts,
    scan,
  ] = await Promise.all([
    prisma.video.count(),
    prisma.publishJob.count({
      where: { status: { in: ["SCHEDULED", "READY", "PLATFORM_SCHEDULED"] } },
    }),
    prisma.publishJob.count({ where: { status: "ACTION_REQUIRED" } }),
    prisma.publishJob.count({ where: { status: "PUBLISHED" } }),
    prisma.publishJob.findMany({
      where: { status: { notIn: ["CANCELLED"] } },
      orderBy: { scheduledAtUtc: "asc" },
      take: 8,
      include: {
        video: {
          select: {
            originalName: true,
            sourceProjectSlug: true,
            thumbnail9x16Path: true,
            durationMs: true,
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
      where: { status: { notIn: ["CANCELLED"] } },
      _count: { _all: true },
    }),
    scanHubzProjects(),
  ]);

  const unimportedCount = scan.projects.filter((p) => !p.alreadyImported).length;
  const jobsByPlatform = new Map(
    platformCounts.map((row) => [row.platform, row._count._all])
  );

  const metrics = [
    {
      label: "Videos in library",
      value: videoCount,
      detail:
        unimportedCount > 0
          ? `${unimportedCount} ready to import`
          : "Synced with hubz-video",
      icon: Film,
    },
    {
      label: "Active schedule",
      value: scheduledCount,
      detail: "Native & local worker",
      icon: Clock,
    },
    {
      label: "Action required",
      value: actionRequiredCount,
      detail: "TikTok assisted tasks",
      icon: AlertCircle,
    },
    {
      label: "Published",
      value: publishedCount,
      detail: "Completed dispatches",
      icon: CheckCircle2,
    },
  ];

  const channels = [
    {
      platform: "YOUTUBE",
      spec: "Native publishAt",
      quota: "100 / day",
      limit: "Up to 180s Shorts",
      jobCount: jobsByPlatform.get("YOUTUBE") ?? 0,
    },
    {
      platform: "FACEBOOK",
      spec: "Native video_reels",
      quota: "30 / 24h",
      limit: "Strict 3–90s (fallback >90s)",
      jobCount: jobsByPlatform.get("FACEBOOK") ?? 0,
    },
    {
      platform: "INSTAGRAM",
      spec: "Resumable rupload",
      quota: "100 / 24h",
      limit: "3s–15m via local worker",
      jobCount: jobsByPlatform.get("INSTAGRAM") ?? 0,
    },
    {
      platform: "TIKTOK",
      spec: "Assisted workflow",
      quota: "Web Scheduler",
      limit: "1-click copy caption & cover",
      jobCount: jobsByPlatform.get("TIKTOK") ?? 0,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Studio overview
          </h1>
          <p className="text-sm text-muted-foreground">
            Track imported short-form reels, upcoming publish schedules, and platform API envelopes.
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
            <span>Batch schedule</span>
          </Button>
        </div>
      </div>

      {/* Bold Neobrutalism KPI Tiles */}
      <section aria-label="Publishing metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((m) => (
          <div key={m.label} className="neo-card p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-heading font-bold text-foreground">
                {m.label}
              </span>
              <m.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="tabular-num font-heading text-4xl font-bold text-foreground">
                {m.value}
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{m.detail}</span>
                {m.label === "Published" && publishedCount > 0 && (
                  <Link
                    href="/analytics"
                    className="font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75 whitespace-nowrap"
                  >
                    Analytics
                  </Link>
                )}
              </div>
            </div>
          </div>
        ))}
      </section>

      {/* Main Split: Upcoming Dispatch Table + Channel Envelopes */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,0.85fr)]">
        <section className="space-y-4 min-w-0">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Upcoming schedule
            </h2>
            <Link
              href="/queue"
              className="text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
            >
              View full queue
            </Link>
          </div>

          <div className="neo-card overflow-x-auto">
            {upcomingJobs.length === 0 ? (
              <div className="flex flex-col items-start justify-between gap-4 p-7 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-foreground">
                    No scheduled jobs yet
                  </h3>
                  <p className="text-xs text-muted-foreground max-w-[46ch]">
                    {unimportedCount > 0
                      ? `${unimportedCount} generated video projects are waiting in your local folders. Import them in Library, then schedule together in Batch Compose.`
                      : "Select imported reels from Library and schedule across all platforms in Batch Compose."}
                  </p>
                </div>
                <Button
                  size="sm"
                  nativeButton={false}
                  render={<Link href={unimportedCount > 0 ? "/library" : "/compose"} />}
                >
                  {unimportedCount > 0 ? "Sync projects" : "Open batch compose"}
                </Button>
              </div>
            ) : (
              <Table className="border-0">
                <TableHeader>
                  <TableRow className="bg-main text-main-foreground hover:bg-main">
                    <TableHead className="font-heading font-bold text-main-foreground">
                      Video
                    </TableHead>
                    <TableHead className="font-heading font-bold text-main-foreground">
                      Platform
                    </TableHead>
                    <TableHead className="font-heading font-bold text-main-foreground">
                      Publish time
                    </TableHead>
                    <TableHead className="font-heading font-bold text-main-foreground">
                      Status
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {upcomingJobs.map((job) => (
                    <TableRow key={job.id} className="row-interactive bg-secondary-background">
                      <TableCell className="py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="media-frame h-11 w-7 shrink-0 rounded-base border-2 border-border">
                            {job.video.thumbnail9x16Path ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={`/api/media/stream/${job.video.thumbnail9x16Path}`}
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
                            <div className="truncate text-sm font-bold text-foreground max-w-[260px]">
                              {job.title ||
                                job.video.sourceProjectSlug ||
                                job.video.originalName}
                            </div>
                            <div className="tabular-num font-mono text-xs text-muted-foreground">
                              {formatDurationMs(job.video.durationMs)}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        <PlatformBadge platform={job.platform} />
                      </TableCell>
                      <TableCell className="tabular-num py-3 text-xs font-bold text-foreground whitespace-nowrap">
                        {formatJakartaDateTime(job.scheduledAtUtc)}
                      </TableCell>
                      <TableCell className="py-3">
                        <PublishStatusBadge status={job.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>

          {/* Recent Imported Reels */}
          {recentVideos.length > 0 && (
            <div className="pt-2 space-y-3">
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-bold tracking-tight text-foreground">
                  Recent library reels
                </h2>
                <Link
                  href="/library"
                  className="text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
                >
                  Browse all ({videoCount})
                </Link>
              </div>
              <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-4">
                {recentVideos.map((v) => {
                  const thumb = v.thumbnail9x16Path || v.thumbnail16x9Path;
                  return (
                    <Link
                      key={v.id}
                      href={`/compose?videos=${v.id}`}
                      className="neo-card overflow-hidden transition-transform duration-150 hover:translate-x-boxShadowX hover:translate-y-boxShadowY hover:shadow-none motion-reduce:transition-none motion-reduce:hover:translate-x-0 motion-reduce:hover:translate-y-0"
                    >
                      <div className="media-frame aspect-[9/14] w-full border-b-2 border-border">
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media/stream/${thumb}`}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center">
                            <Film className="size-6 text-muted-foreground" aria-hidden="true" />
                          </div>
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <div className="truncate text-xs font-bold text-foreground">
                          {v.sourceProjectSlug ?? v.originalName}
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

        {/* Right: Channel Envelopes */}
        <aside className="space-y-4 min-w-0">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Channel envelopes
            </h2>
            <Link
              href="/accounts"
              className="text-xs font-bold underline decoration-2 underline-offset-4 hover:opacity-75"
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
                  <span className="font-medium text-foreground">{ch.spec}</span>
                  <span className="tabular-num font-mono">
                    {ch.jobCount} {ch.jobCount === 1 ? "job" : "jobs"}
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
