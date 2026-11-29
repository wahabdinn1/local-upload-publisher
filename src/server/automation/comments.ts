import { getEnv } from "@/lib/env";
import { DEFAULT_API_TIMEOUT_MS, fetchWithTimeout } from "@/lib/http";
import { getValidGoogleAccessToken, YOUTUBE_CAPTION_SCOPE } from "@/lib/oauth/google";
import { getValidMetaAccountToken } from "@/lib/oauth/meta";
import { prisma } from "@/lib/prisma";

const YT_COMMENT_THREADS_URL =
  "https://www.googleapis.com/youtube/v3/commentThreads?part=snippet";

export type CommentPostOutcome = {
  status: "POSTED" | "SKIPPED" | "FAILED";
  commentId?: string;
  reason?: string;
};

export type AutoCommentCandidate = {
  platform: string;
  status: string;
  remotePostId: string | null;
  pinnedComment: string | null;
  platformOptionsJson: string;
};

function parseOptions(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function shouldPostAutoComment(job: AutoCommentCandidate): boolean {
  if (job.status !== "PUBLISHED") return false;
  if (!job.remotePostId) return false;
  if (
    job.platform !== "YOUTUBE" &&
    job.platform !== "FACEBOOK" &&
    job.platform !== "INSTAGRAM"
  ) {
    return false;
  }
  const text = job.pinnedComment?.trim();
  if (!text) return false;

  const opts = parseOptions(job.platformOptionsJson);
  if (opts.autoPostComment !== true) return false;
  if (
    opts.commentStatus === "POSTED" ||
    opts.commentStatus === "SKIPPED" ||
    opts.commentStatus === "FAILED"
  ) {
    return false;
  }
  return true;
}

function isMetaPermissionFailure(
  httpStatus: number,
  payload: { error?: { code?: number; message?: string } } | null
): boolean {
  const code = payload?.error?.code;
  const msg = (payload?.error?.message ?? "").toLowerCase();
  return (
    httpStatus === 403 ||
    code === 10 ||
    code === 200 ||
    msg.includes("permission") ||
    msg.includes("pages_manage_engagement") ||
    msg.includes("instagram_manage_comments")
  );
}

export async function postYouTubeFirstComment(opts: {
  videoId: string;
  text: string;
  accessToken: string;
  scopes: string[];
  fetchImpl?: typeof fetch;
}): Promise<CommentPostOutcome> {
  if (!opts.scopes.includes(YOUTUBE_CAPTION_SCOPE)) {
    return {
      status: "SKIPPED",
      reason:
        "YouTube account is missing youtube.force-ssl scope. Reconnect YouTube with captions/comments scope in Accounts.",
    };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchWithTimeout(
    YT_COMMENT_THREADS_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        snippet: {
          videoId: opts.videoId,
          topLevelComment: {
            snippet: {
              textOriginal: opts.text.trim(),
            },
          },
        },
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> };
  };

  if (!res.ok || !data.id) {
    const reason = data.error?.errors?.[0]?.reason;
    const msg =
      data.error?.message ||
      data.error?.errors?.[0]?.message ||
      `YouTube commentThreads.insert failed (HTTP ${res.status})`;
    if (res.status === 403 || reason === "commentsDisabled" || reason === "insufficientPermissions") {
      return { status: "SKIPPED", reason: msg };
    }
    return { status: "FAILED", reason: msg };
  }

  return { status: "POSTED", commentId: data.id };
}

async function postMetaFirstComment(opts: {
  nodeId: string;
  text: string;
  accessToken: string;
  graphVersion: string;
  platformLabel: "Facebook" | "Instagram";
  requiredScope: "pages_manage_engagement" | "instagram_manage_comments";
  fetchImpl?: typeof fetch;
}): Promise<CommentPostOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    message: opts.text.trim(),
    access_token: opts.accessToken,
  });

  const res = await fetchWithTimeout(
    `https://graph.facebook.com/${opts.graphVersion}/${encodeURIComponent(opts.nodeId)}/comments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { code?: number; message?: string };
  };

  if (!res.ok || !data.id) {
    const msg = data.error?.message ?? `${opts.platformLabel} comment failed (HTTP ${res.status})`;
    if (isMetaPermissionFailure(res.status, data)) {
      return {
        status: "SKIPPED",
        reason: `${opts.platformLabel} auto-comment requires ${opts.requiredScope}: ${msg}`,
      };
    }
    return { status: "FAILED", reason: msg };
  }

  return { status: "POSTED", commentId: data.id };
}

export function postFacebookFirstComment(opts: {
  videoId: string;
  text: string;
  accessToken: string;
  graphVersion: string;
  fetchImpl?: typeof fetch;
}): Promise<CommentPostOutcome> {
  return postMetaFirstComment({
    nodeId: opts.videoId,
    text: opts.text,
    accessToken: opts.accessToken,
    graphVersion: opts.graphVersion,
    platformLabel: "Facebook",
    requiredScope: "pages_manage_engagement",
    fetchImpl: opts.fetchImpl,
  });
}

export function postInstagramFirstComment(opts: {
  mediaId: string;
  text: string;
  accessToken: string;
  graphVersion: string;
  fetchImpl?: typeof fetch;
}): Promise<CommentPostOutcome> {
  return postMetaFirstComment({
    nodeId: opts.mediaId,
    text: opts.text,
    accessToken: opts.accessToken,
    graphVersion: opts.graphVersion,
    platformLabel: "Instagram",
    requiredScope: "instagram_manage_comments",
    fetchImpl: opts.fetchImpl,
  });
}

export async function postAutoCommentForJob(jobId: string): Promise<CommentPostOutcome | null> {
  const job = await prisma.publishJob.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      platform: true,
      status: true,
      accountId: true,
      remotePostId: true,
      pinnedComment: true,
      platformOptionsJson: true,
    },
  });
  if (!job || !shouldPostAutoComment(job)) return null;

  // Guard against duplicate comment attempts if already logged
  const existingSuccess = await prisma.publishAttempt.findFirst({
    where: { jobId: job.id, stage: "COMMENT", status: "SUCCESS" },
    select: { id: true },
  });
  if (existingSuccess) return null;

  const startedAt = Date.now();
  const commentText = job.pinnedComment!.trim();
  const graphVersion = getEnv().META_GRAPH_API_VERSION;

  let outcome: CommentPostOutcome;
  try {
    let accountId = job.accountId;
    if (!accountId) {
      const fallback = await prisma.connectedAccount.findFirst({
        where: { platform: job.platform, status: "CONNECTED" },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });
      accountId = fallback?.id ?? null;
    }

    if (!accountId) {
      outcome = {
        status: "SKIPPED",
        reason: `No connected ${job.platform} account found for auto-comment.`,
      };
    } else if (job.platform === "YOUTUBE") {
      const { accessToken, scopes } = await getValidGoogleAccessToken(accountId);
      outcome = await postYouTubeFirstComment({
        videoId: job.remotePostId!,
        text: commentText,
        accessToken,
        scopes,
      });
    } else if (job.platform === "FACEBOOK") {
      const { accessToken } = await getValidMetaAccountToken(accountId, "FACEBOOK");
      outcome = await postFacebookFirstComment({
        videoId: job.remotePostId!,
        text: commentText,
        accessToken,
        graphVersion,
      });
    } else {
      const { accessToken } = await getValidMetaAccountToken(accountId, "INSTAGRAM");
      outcome = await postInstagramFirstComment({
        mediaId: job.remotePostId!,
        text: commentText,
        accessToken,
        graphVersion,
      });
    }
  } catch (err) {
    outcome = {
      status: "FAILED",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  const nextOpts: Record<string, unknown> = {
    ...parseOptions(job.platformOptionsJson),
    commentStatus: outcome.status,
    ...(outcome.commentId ? { commentRemoteId: outcome.commentId } : {}),
    ...(outcome.reason ? { commentError: outcome.reason.slice(0, 300) } : {}),
    commentUpdatedAt: new Date().toISOString(),
  };

  await prisma.$transaction([
    prisma.publishJob.update({
      where: { id: job.id },
      data: { platformOptionsJson: JSON.stringify(nextOpts) },
    }),
    prisma.publishAttempt.create({
      data: {
        jobId: job.id,
        stage: "COMMENT",
        status:
          outcome.status === "POSTED"
            ? "SUCCESS"
            : outcome.status === "SKIPPED"
              ? "SKIPPED"
              : "ERROR",
        durationMs: Date.now() - startedAt,
        sanitizedResponse:
          outcome.status === "POSTED"
            ? `Posted first comment (${outcome.commentId ?? "ok"})`
            : outcome.status === "SKIPPED"
              ? outcome.reason?.slice(0, 300) ?? "Auto-comment skipped"
              : null,
        errorMessage:
          outcome.status === "FAILED" ? outcome.reason?.slice(0, 300) ?? "Auto-comment failed" : null,
      },
    }),
  ]);

  return outcome;
}

export async function processPendingAutoComments(): Promise<{
  checked: number;
  posted: number;
  skipped: number;
  failed: number;
}> {
  const jobs = await prisma.publishJob.findMany({
    where: {
      status: "PUBLISHED",
      remotePostId: { not: null },
      pinnedComment: { not: null },
      platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM"] },
    },
    select: {
      id: true,
      platform: true,
      status: true,
      remotePostId: true,
      pinnedComment: true,
      platformOptionsJson: true,
    },
  });

  const eligible = jobs.filter((j) => shouldPostAutoComment(j));
  let posted = 0;
  let skipped = 0;
  let failed = 0;

  for (const job of eligible) {
    const res = await postAutoCommentForJob(job.id);
    if (!res) continue;
    if (res.status === "POSTED") posted += 1;
    else if (res.status === "SKIPPED") skipped += 1;
    else failed += 1;
  }

  return { checked: eligible.length, posted, skipped, failed };
}
