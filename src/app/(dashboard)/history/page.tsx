import Link from "next/link";
import { ExternalLink, Send } from "lucide-react";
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
import { prisma } from "@/lib/prisma";
import { formatJakartaDateTime, resolveEffectiveCalendarDate } from "@/lib/time";

export const dynamic = "force-dynamic";

function readCommentBadge(platformOptionsJson: string): {
  label: string;
  cls: string;
  title?: string;
} | null {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as {
      commentStatus?: string;
      commentError?: string;
    };
    if (parsed.commentStatus === "POSTED") {
      return { label: "Commented", cls: "pill-success" };
    }
    if (parsed.commentStatus === "SKIPPED") {
      return {
        label: "Comment skipped",
        cls: "pill-warning",
        title: parsed.commentError,
      };
    }
    if (parsed.commentStatus === "FAILED") {
      return {
        label: "Comment failed",
        cls: "pill-error",
        title: parsed.commentError,
      };
    }
  } catch {
    // ignore malformed options
  }
  return null;
}

export default async function HistoryPage() {
  const jobs = await prisma.publishJob.findMany({
    where: {
      status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED", "FAILED", "CANCELLED"] },
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      video: { select: { sourceProjectSlug: true, originalName: true } },
      _count: { select: { attempts: true } },
    },
  });

  return (
    <div className="space-y-7">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
          Publish history
        </h1>
        <p className="text-sm text-muted-foreground">
          Last 100 completed, platform-scheduled, failed, or cancelled publish jobs.
        </p>
      </div>

      <section className="neo-card overflow-x-auto">
        {jobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
            <h2 className="text-base font-bold text-foreground">
              No publish history recorded yet
            </h2>
            <p className="max-w-[44ch] text-xs text-muted-foreground">
              Completed, platform-scheduled, failed, or cancelled dispatches will appear here once you queue videos.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
                <Send className="size-3.5" aria-hidden="true" />
                <span>Open batch compose</span>
              </Button>
              <Button
                size="sm"
                variant="neutral"
                nativeButton={false}
                render={<Link href="/queue" />}
              >
                <span>View active queue</span>
              </Button>
            </div>
          </div>
        ) : (
          <Table className="border-0">
            <TableHeader>
              <TableRow className="bg-main text-main-foreground hover:bg-main">
                <TableHead className="font-heading font-bold text-main-foreground">
                  Video / title
                </TableHead>
                <TableHead className="font-heading font-bold text-main-foreground">
                  Platform
                </TableHead>
                <TableHead className="font-heading font-bold text-main-foreground">
                  Scheduled (WIB)
                </TableHead>
                <TableHead className="font-heading font-bold text-main-foreground">
                  Status
                </TableHead>
                <TableHead className="font-heading font-bold text-main-foreground">
                  Attempts
                </TableHead>
                <TableHead className="font-heading font-bold text-main-foreground">
                  Link
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((job) => (
                <TableRow key={job.id} className="row-interactive bg-secondary-background">
                  <TableCell className="py-3 font-bold text-foreground">
                    {job.title || job.video.sourceProjectSlug || job.video.originalName}
                  </TableCell>
                  <TableCell className="py-3">
                    <PlatformBadge platform={job.platform} />
                  </TableCell>
                  <TableCell className="tabular-num font-mono py-3 text-xs font-bold text-foreground whitespace-nowrap">
                    {formatJakartaDateTime(
                      resolveEffectiveCalendarDate({
                        status: job.status,
                        scheduledAtUtc: job.scheduledAtUtc,
                        updatedAt: job.updatedAt,
                      })
                    )}
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PublishStatusBadge status={job.status} />
                      {(() => {
                        const badge = readCommentBadge(job.platformOptionsJson);
                        if (!badge) return null;
                        return (
                          <span
                            title={badge.title}
                            className={`${badge.cls} rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap`}
                          >
                            {badge.label}
                          </span>
                        );
                      })()}
                    </div>
                  </TableCell>
                  <TableCell className="tabular-num py-3 text-xs font-bold text-foreground">
                    {job._count.attempts}
                  </TableCell>
                  <TableCell className="py-3">
                    {job.publishedUrl ? (
                      <a
                        href={job.publishedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold underline decoration-2 underline-offset-4"
                      >
                        <span>Open post</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
