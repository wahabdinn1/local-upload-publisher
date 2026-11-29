import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { getValidGoogleAccessToken } from "@/lib/oauth/google";
import { prisma } from "@/lib/prisma";
import { postAutoCommentForJob } from "@/server/automation/comments";
import { publishYouTubeVideoNow } from "@/server/platforms/youtube";

const META_BUSINESS_SUITE_CALENDAR_URL =
  "https://business.facebook.com/latest/content_calendar";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const job = await prisma.publishJob.findUnique({ where: { id } });
  if (!job) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }

  if (job.status === "PUBLISHED") {
    return NextResponse.json({
      job,
      action: "already_published",
      message: "This job is already published.",
    });
  }

  if (job.status === "PROCESSING") {
    return NextResponse.json(
      { error: "This job is already uploading right now." },
      { status: 409 }
    );
  }

  if (job.platform === "TIKTOK") {
    const connectedTikTok = job.accountId
      ? await prisma.connectedAccount.findFirst({
          where: { id: job.accountId, platform: "TIKTOK", status: "CONNECTED" },
          select: { id: true },
        })
      : await prisma.connectedAccount.findFirst({
          where: { platform: "TIKTOK", status: "CONNECTED" },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
    if (!connectedTikTok) {
      return NextResponse.json(
        {
          error:
            "No connected TikTok account found. Connect TikTok in Accounts for Inbox Draft upload, or use Assisted Mode.",
        },
        { status: 400 }
      );
    }
  }

  // Case 1: Already uploaded and natively scheduled on the remote platform
  if (job.status === "PLATFORM_SCHEDULED") {
    if (job.platform === "FACEBOOK") {
      return NextResponse.json(
        {
          error:
            "Facebook Reels API cannot switch an already scheduled Reel to published. Open Meta Business Suite Planner, click Publish now, then click Sync status here.",
          metaBusinessSuiteUrl: META_BUSINESS_SUITE_CALENDAR_URL,
        },
        { status: 409 }
      );
    }

    if (job.platform === "YOUTUBE" && job.remotePostId) {
      let accountId = job.accountId;
      if (!accountId) {
        const fallback = await prisma.connectedAccount.findFirst({
          where: { platform: "YOUTUBE", status: "CONNECTED" },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
        accountId = fallback?.id ?? null;
      }
      if (!accountId) {
        return NextResponse.json(
          { error: "No connected YouTube channel found. Reconnect in Accounts." },
          { status: 400 }
        );
      }

      let madeForKids = false;
      try {
        const opts = JSON.parse(job.platformOptionsJson || "{}") as {
          selfDeclaredMadeForKids?: boolean;
        };
        madeForKids = Boolean(opts.selfDeclaredMadeForKids);
      } catch {
        // ignore malformed options
      }

      try {
        const { accessToken } = await getValidGoogleAccessToken(accountId);
        await publishYouTubeVideoNow({
          videoId: job.remotePostId,
          accessToken,
          selfDeclaredMadeForKids: madeForKids,
        });
      } catch (err) {
        return NextResponse.json(
          {
            error:
              err instanceof Error
                ? err.message
                : "Failed to publish scheduled YouTube video.",
          },
          { status: 502 }
        );
      }

      const now = new Date();
      const updated = await prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: "PUBLISHED",
          scheduledAtUtc: now,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });

      await postAutoCommentForJob(job.id).catch(() => null);

      return NextResponse.json({
        job: updated,
        action: "published_live",
        message: "YouTube video switched to Public immediately.",
      });
    }

    return NextResponse.json(
      { error: "Cannot force-publish this platform-scheduled job." },
      { status: 400 }
    );
  }

  // Case 2: Local queued job (SCHEDULED, READY, RETRY_WAIT, FAILED, DRAFT) -> upload immediately
  const now = new Date();
  const updated = await prisma.publishJob.update({
    where: { id: job.id },
    data: {
      status: "READY",
      scheduledAtUtc: now,
      attemptCount: 0,
      nextRetryAt: null,
      lockedAt: null,
      lockedUntil: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    },
  });

  return NextResponse.json({
    job: updated,
    action: "queued_now",
    message: "Moved to immediate upload. Local worker will start within 5 seconds.",
  });
}
