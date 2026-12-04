import Link from "next/link";
import { ExternalLink, Send } from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import { Button } from "@/components/ui/button";
import { TikTokUrlButton } from "@/features/history/tiktok-url-button";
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
import { resolveVideoDisplayTitle } from "@/lib/video-title";

export const dynamic = "force-dynamic";

function readTikTokModeBadge(
  platformOptionsJson: string,
  remotePostId: string | null
): { label: string; title: string } {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as { mode?: string };
    if (parsed.mode === "DIRECT_POST" || remotePostId?.startsWith("v_pub_file")) {
      return {
        label: "Direct Post (Private)",
        title:
          "Published directly to TikTok as Private (SELF_ONLY in Sandbox) — check Profile Lock tab in the TikTok app",
      };
    }
  } catch {
    // ignore malformed options
  }
  return {
    label: "Inbox Draft",
    title: "Sent to TikTok Inbox Drafts — finish posting in the TikTok app",
  };
}

function readCommentBadge(platformOptionsJson: string): {
  label: string;
  cls: string;
  muted?: boolean;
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
        label: "No auto-comment",
        cls: "",
        muted: true,
        title: parsed.commentError || "Auto-comment scope not enabled for this channel",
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

function readFbStoryBadge(
  platformOptionsJson: string,
  jobStatus: string
): {
  label: string;
  cls: string;
  muted?: boolean;
  title?: string;
} | null {
  try {
    const parsed = JSON.parse(platformOptionsJson || "{}") as {
      autoPostFbStory?: boolean;
      fbStoryStatus?: string;
      fbStoryError?: string;
    };
    if (parsed.fbStoryStatus === "POSTED") {
      return { label: "FB Story", cls: "pill-success", title: "30s teaser posted to Facebook Story" };
    }
    if (parsed.fbStoryStatus === "SKIPPED") {
      return {
        label: "Story skipped",
        cls: "",
        muted: true,
        title: parsed.fbStoryError || "Facebook Story skipped",
      };
    }
    if (parsed.fbStoryStatus === "FAILED") {
      return {
        label: "Story failed",
        cls: "pill-error",
        title: parsed.fbStoryError,
      };
    }
    if (parsed.autoPostFbStory === true && jobStatus === "PUBLISHED") {
      return {
        label: "Story (+5m)",
        cls: "pill-info",
        title: "Scheduled to post 30s teaser to Facebook Story 5 minutes after live",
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
      video: {
        select: { sourceProjectSlug: true, originalName: true, importedKitJson: true },
      },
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

      <section className="neo-card overflow-hidden">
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
          <div className="max-h-[75vh] overflow-auto">
            <Table className="border-0">
              <TableHeader className="sticky top-0 z-10">
                <TableRow className="table-head-wash">
                  <TableHead className="font-heading font-bold text-foreground">
                    Video / title
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Platform
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground whitespace-nowrap">
                    Scheduled (WIB)
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Status
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Attempts
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Link
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job) => {
                  const displayTitle = resolveVideoDisplayTitle({
                    jobTitle: job.title,
                    metadataJson: job.video.importedKitJson,
                    sourceProjectSlug: job.video.sourceProjectSlug,
                    originalName: job.video.originalName,
                  });
                  return (
                    <TableRow key={job.id} className="row-interactive bg-secondary-background">
                      <TableCell className="py-3 font-bold text-foreground">
                        {displayTitle}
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
                          {job.platform === "TIKTOK" &&
                            job.status === "PUBLISHED" &&
                            !job.publishedUrl &&
                            (() => {
                              const ttBadge = readTikTokModeBadge(
                                job.platformOptionsJson,
                                job.remotePostId
                              );
                              return (
                                <span
                                  title={ttBadge.title}
                                  className="pill-info rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
                                >
                                  {ttBadge.label}
                                </span>
                              );
                            })()}
                          {(() => {
                            const badge = readCommentBadge(job.platformOptionsJson);
                            if (!badge) return null;
                            if (badge.muted) {
                              return (
                                <span
                                  title={badge.title}
                                  className="text-[11px] font-medium text-muted-foreground whitespace-nowrap"
                                >
                                  {badge.label}
                                </span>
                              );
                            }
                            return (
                              <span
                                title={badge.title}
                                className={`${badge.cls} rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap`}
                              >
                                {badge.label}
                              </span>
                            );
                          })()}
                          {job.platform === "FACEBOOK" &&
                            (() => {
                              const storyBadge = readFbStoryBadge(
                                job.platformOptionsJson,
                                job.status
                              );
                              if (!storyBadge) return null;
                              if (storyBadge.muted) {
                                return (
                                  <span
                                    title={storyBadge.title}
                                    className="text-[11px] font-medium text-muted-foreground whitespace-nowrap"
                                  >
                                    {storyBadge.label}
                                  </span>
                                );
                              }
                              return (
                                <span
                                  title={storyBadge.title}
                                  className={`${storyBadge.cls} rounded-base px-2 py-0.5 text-[11px] font-bold whitespace-nowrap`}
                                >
                                  {storyBadge.label}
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
                            className="inline-flex min-h-8 items-center gap-1 text-xs font-bold underline decoration-2 underline-offset-4 whitespace-nowrap"
                          >
                            <span>Open post</span>
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        ) : job.platform === "TIKTOK" && job.status === "PUBLISHED" ? (
                          <TikTokUrlButton jobId={job.id} videoTitle={displayTitle} />
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
