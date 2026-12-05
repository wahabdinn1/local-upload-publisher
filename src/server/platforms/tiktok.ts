import fs from "node:fs/promises";
import { fetchWithTimeout, UPLOAD_CHUNK_TIMEOUT_MS } from "@/lib/http";
import { getValidTikTokAccessToken } from "@/lib/oauth/tiktok";
import { prisma } from "@/lib/prisma";
import { classifyHttpErrorRetryable, PlatformApiError } from "../publishing/retry";
import { validateForPlatform } from "../publishing/validation";
import type { PlatformAdapter, PublishInput, PublishResult } from "./types";

const TIKTOK_INBOX_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";
const TIKTOK_DIRECT_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/video/init/";
const TIKTOK_CREATOR_INFO_URL = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/";
const TIKTOK_STATUS_FETCH_URL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/";

const SINGLE_CHUNK_MAX_BYTES = 64 * 1024 * 1024;
const MULTI_CHUNK_SIZE_BYTES = 10 * 1024 * 1024;

export type TikTokPrivacyLevel =
  | "PUBLIC_TO_EVERYONE"
  | "MUTUAL_FOLLOW_FRIENDS"
  | "FOLLOWER_OF_CREATOR"
  | "SELF_ONLY";

export function selectTikTokPrivacyLevel(
  requested: "PUBLIC" | "UNLISTED" | "PRIVATE",
  availableOptions?: string[]
): TikTokPrivacyLevel {
  const options = availableOptions && availableOptions.length > 0 ? availableOptions : ["SELF_ONLY"];
  if (requested === "PUBLIC" && options.includes("PUBLIC_TO_EVERYONE")) {
    return "PUBLIC_TO_EVERYONE";
  }
  if (options.includes("SELF_ONLY")) {
    return "SELF_ONLY";
  }
  return (options[0] as TikTokPrivacyLevel) ?? "SELF_ONLY";
}

async function fetchCreatorPrivacyOptions(accessToken: string): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(TIKTOK_CREATOR_INFO_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      data?: { privacy_level_options?: string[] };
    };
    return Array.isArray(data.data?.privacy_level_options)
      ? data.data.privacy_level_options
      : ["SELF_ONLY"];
  } catch {
    return ["SELF_ONLY"];
  }
}

export type TikTokChunkPlan = {
  videoSize: number;
  chunkSize: number;
  totalChunkCount: number;
  ranges: Array<{ start: number; end: number; length: number }>;
};

/**
 * Computes TikTok Content Posting API FILE_UPLOAD chunk ranges.
 * - <= 64 MiB: single chunk (chunk_size = video_size, total_chunk_count = 1).
 * - > 64 MiB: 10 MiB chunks; total_chunk_count = floor(video_size / chunk_size),
 *   with trailing bytes absorbed into the final chunk (allowed up to 128 MiB by TikTok).
 */
export function computeTikTokChunkPlan(videoSize: number): TikTokChunkPlan {
  if (!Number.isInteger(videoSize) || videoSize <= 0) {
    throw new Error("Video file size must be a positive integer.");
  }

  if (videoSize <= SINGLE_CHUNK_MAX_BYTES) {
    return {
      videoSize,
      chunkSize: videoSize,
      totalChunkCount: 1,
      ranges: [{ start: 0, end: videoSize - 1, length: videoSize }],
    };
  }

  const chunkSize = MULTI_CHUNK_SIZE_BYTES;
  const totalChunkCount = Math.floor(videoSize / chunkSize);
  const ranges: Array<{ start: number; end: number; length: number }> = [];

  for (let i = 0; i < totalChunkCount; i++) {
    const start = i * chunkSize;
    const end = i === totalChunkCount - 1 ? videoSize - 1 : start + chunkSize - 1;
    ranges.push({ start, end, length: end - start + 1 });
  }

  return { videoSize, chunkSize, totalChunkCount, ranges };
}

async function resolveTikTokAccountId(accountId?: string | null): Promise<string | null> {
  if (accountId) return accountId;
  const fallback = await prisma.connectedAccount.findFirst({
    where: { platform: "TIKTOK", status: "CONNECTED" },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  return fallback?.id ?? null;
}

async function pollTikTokPublishStatus(
  accessToken: string,
  publishId: string
): Promise<{ status: string; failReason?: string; publicPostId?: string }> {
  const maxAttempts = 15;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetchWithTimeout(TIKTOK_STATUS_FETCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      data?: {
        status?: string;
        fail_reason?: string;
        publicaly_available_post_id?: Array<string | number>;
      };
      error?: { code?: string; message?: string };
    };

    const status = data.data?.status;
    if (status === "SEND_TO_USER_INBOX" || status === "PUBLISH_COMPLETE") {
      const rawId = data.data?.publicaly_available_post_id?.[0];
      return {
        status,
        publicPostId: rawId != null ? String(rawId) : undefined,
      };
    }
    if (status === "FAILED") {
      return { status, failReason: data.data?.fail_reason || "TikTok rejected the uploaded video." };
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  return { status: "PROCESSING_UPLOAD" };
}

export const tiktokAdapter: PlatformAdapter = {
  platform: "TIKTOK",

  validate(input: PublishInput) {
    return validateForPlatform({
      platform: "TIKTOK",
      durationMs: input.durationMs,
      width: input.width,
      height: input.height,
      title: input.title,
      caption: input.caption,
      attributionText: input.attributionText,
      scheduledAt: input.scheduledAt,
      platformOptions: input.platformOptions,
    });
  },

  async publishOrSchedule(input: PublishInput): Promise<PublishResult> {
    const validationErrors = this.validate(input).filter((i) => i.level === "error");
    if (validationErrors.length > 0) {
      throw new PlatformApiError({
        message: validationErrors.map((i) => i.message).join(" "),
        code: "VALIDATION_ERROR",
        retryable: false,
      });
    }

    const accountId = await resolveTikTokAccountId(input.accountId);
    if (!accountId) {
      return {
        status: "ACTION_REQUIRED",
        message:
          "No connected TikTok account. Ready for assisted upload via TikTok Web Scheduler (caption, hashtags, pinned comment, and local file prepared).",
      };
    }

    const { accessToken, scopes } = await getValidTikTokAccessToken(accountId);
    const hasUploadScope = scopes.includes("video.upload");
    const hasPublishScope = scopes.includes("video.publish");
    if (!hasUploadScope && !hasPublishScope) {
      return {
        status: "ACTION_REQUIRED",
        message:
          "Connected TikTok account is missing video.upload / video.publish scopes. Reconnect in Accounts or use Assisted Mode.",
      };
    }

    const requestedMode =
      typeof input.platformOptions?.mode === "string" ? input.platformOptions.mode : null;
    const useDirectPost =
      hasPublishScope && (requestedMode === "DIRECT_POST" || (!requestedMode && !hasUploadScope));

    const existingJob = await prisma.publishJob.findUnique({
      where: { id: input.jobId },
      select: { remoteContainerId: true },
    });

    const finalizeFromPoll = (
      poll: { status: string; failReason?: string; publicPostId?: string },
      publishId: string,
      privacyLevel: TikTokPrivacyLevel
    ): PublishResult => {
      if (poll.status === "FAILED") {
        throw new PlatformApiError({
          message: poll.failReason || "TikTok failed to process the uploaded video.",
          code: "TIKTOK_PUBLISH_FAILED",
          retryable: false,
        });
      }

      if (poll.status === "SEND_TO_USER_INBOX") {
        return {
          status: "ACTION_REQUIRED",
          remoteId: publishId,
          remoteContainerId: publishId,
          message:
            "Sent to TikTok Inbox Drafts. Finish posting in the TikTok app, then click Mark published.",
        };
      }

      if (poll.status === "PUBLISH_COMPLETE") {
        const publicUrl = poll.publicPostId
          ? `https://www.tiktok.com/@/video/${poll.publicPostId}`
          : undefined;
        return {
          status: "PUBLISHED",
          remoteId: poll.publicPostId ?? publishId,
          remoteContainerId: publishId,
          remoteUrl: publicUrl,
          message: useDirectPost
            ? `Published directly to TikTok (${privacyLevel === "PUBLIC_TO_EVERYONE" ? "Public" : "Private / SELF_ONLY — check Profile Lock tab"}).`
            : "Published on TikTok.",
        };
      }

      throw new PlatformApiError({
        message: "TikTok is still processing the uploaded video; will check status again shortly.",
        code: "TIKTOK_PROCESSING_PENDING",
        retryable: true,
        retryAfterSec: 30,
      });
    };

    if (existingJob?.remoteContainerId) {
      const resumedPoll = await pollTikTokPublishStatus(
        accessToken,
        existingJob.remoteContainerId
      );
      if (resumedPoll.status !== "FAILED") {
        return finalizeFromPoll(resumedPoll, existingJob.remoteContainerId, "SELF_ONLY");
      }
      await prisma.publishJob
        .update({ where: { id: input.jobId }, data: { remoteContainerId: null } })
        .catch(() => null);
    }

    const stat = await fs.stat(input.filePath);
    const plan = computeTikTokChunkPlan(stat.size);

    await input.onProgress?.({
      jobId: input.jobId,
      stage: "INITIALIZING",
      bytesUploaded: 0,
      totalBytes: plan.videoSize,
      bytesPerSec: 0,
      percent: 0,
      updatedAt: new Date().toISOString(),
    });

    const fullCaption = input.attributionText
      ? `${input.caption}\n\n${input.attributionText}`.trim()
      : input.caption.trim();

    let privacyLevel: TikTokPrivacyLevel = "SELF_ONLY";
    let initUrl = TIKTOK_INBOX_INIT_URL;
    let initBody: Record<string, unknown> = {
      source_info: {
        source: "FILE_UPLOAD",
        video_size: plan.videoSize,
        chunk_size: plan.chunkSize,
        total_chunk_count: plan.totalChunkCount,
      },
    };

    if (useDirectPost) {
      const privacyOptions = await fetchCreatorPrivacyOptions(accessToken);
      privacyLevel = selectTikTokPrivacyLevel(input.privacy ?? "PUBLIC", privacyOptions);
      initUrl = TIKTOK_DIRECT_INIT_URL;
      initBody = {
        post_info: {
          title: fullCaption.slice(0, 2200),
          privacy_level: privacyLevel,
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
        },
        source_info: {
          source: "FILE_UPLOAD",
          video_size: plan.videoSize,
          chunk_size: plan.chunkSize,
          total_chunk_count: plan.totalChunkCount,
        },
      };
    }

    const initRes = await fetchWithTimeout(initUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(initBody),
    });

    const initData = (await initRes.json().catch(() => ({}))) as {
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    };

    if (
      !initRes.ok ||
      (initData.error?.code && initData.error.code !== "ok") ||
      !initData.data?.upload_url ||
      !initData.data?.publish_id
    ) {
      throw new PlatformApiError({
        message:
          initData.error?.message ||
          initData.error?.code ||
          `TikTok ${useDirectPost ? "Direct Post" : "Inbox"} upload init failed (HTTP ${initRes.status})`,
        code: initData.error?.code || `TIKTOK_HTTP_${initRes.status}`,
        httpStatus: initRes.status,
        retryable: classifyHttpErrorRetryable(initRes.status, initData.error?.code),
      });
    }

    const { publish_id: publishId, upload_url: uploadUrl } = initData.data;
    const startedAt = Date.now();
    let bytesUploaded = 0;

    const handle = await fs.open(input.filePath, "r");
    try {
      for (const range of plan.ranges) {
        const buffer = Buffer.allocUnsafe(range.length);
        const { bytesRead } = await handle.read(buffer, 0, range.length, range.start);
        const payload = bytesRead === range.length ? buffer : buffer.subarray(0, bytesRead);

        const putRes = await fetchWithTimeout(
          uploadUrl,
          {
            method: "PUT",
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(payload.length),
              "Content-Range": `bytes ${range.start}-${range.start + payload.length - 1}/${plan.videoSize}`,
            },
            body: payload,
          },
          UPLOAD_CHUNK_TIMEOUT_MS
        );

        if (!putRes.ok) {
          const text = await putRes.text().catch(() => "");
          throw new PlatformApiError({
            message: `TikTok video chunk upload failed (HTTP ${putRes.status})${text ? `: ${text.slice(0, 180)}` : ""}`,
            code: `TIKTOK_UPLOAD_HTTP_${putRes.status}`,
            httpStatus: putRes.status,
            retryable: classifyHttpErrorRetryable(putRes.status),
          });
        }

        bytesUploaded += payload.length;
        const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
        await input.onProgress?.({
          jobId: input.jobId,
          stage: "UPLOADING_VIDEO",
          bytesUploaded,
          totalBytes: plan.videoSize,
          bytesPerSec: Math.round(bytesUploaded / elapsedSec),
          percent: Math.min(95, Math.round((bytesUploaded / plan.videoSize) * 100)),
          updatedAt: new Date().toISOString(),
        });
      }
    } finally {
      await handle.close();
    }

    // Persist publishId so a processing-timeout retry polls status instead of re-uploading
    await prisma.publishJob
      .update({
        where: { id: input.jobId },
        data: { remoteContainerId: publishId },
      })
      .catch(() => null);

    await input.onProgress?.({
      jobId: input.jobId,
      stage: "FINALIZING",
      bytesUploaded: plan.videoSize,
      totalBytes: plan.videoSize,
      bytesPerSec: 0,
      percent: 98,
      updatedAt: new Date().toISOString(),
    });

    const poll = await pollTikTokPublishStatus(accessToken, publishId);
    return finalizeFromPoll(poll, publishId, privacyLevel);
  },
};
