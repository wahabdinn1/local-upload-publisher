import fs from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { fetchWithTimeout, UPLOAD_CHUNK_TIMEOUT_MS } from "@/lib/http";
import { getValidMetaAccountToken, markMetaAccountReauthRequired } from "@/lib/oauth/meta";
import { prisma } from "@/lib/prisma";
import { PlatformApiError } from "../publishing/retry";
import { validateForPlatform } from "../publishing/validation";
import {
  classifyMetaGraphError,
  combineCaptionWithAttribution,
  type MetaGraphErrorPayload,
  probeMetaRuploadProgress,
  throwMetaGraphError,
  uploadFileToMetaRupload,
} from "./meta-common";
import type { PlatformAdapter, PublishInput, PublishResult } from "./types";

const TEN_MINUTES_MS = 10 * 60 * 1000;
const TWENTY_NINE_DAYS_MS = 29 * 24 * 60 * 60 * 1000;
const ONE_EIGHTY_DAYS_MS = 180 * 24 * 60 * 60 * 1000;

export function buildFacebookReelFinishParams(
  input: {
    videoId: string;
    title?: string | null;
    caption: string;
    attributionText?: string | null;
    scheduledAt: Date;
  },
  nowMs = Date.now()
): {
  upload_phase: "finish";
  video_id: string;
  video_state: "SCHEDULED" | "PUBLISHED";
  scheduled_publish_time?: number;
  title?: string;
  description: string;
} {
  const leadMs = input.scheduledAt.getTime() - nowMs;
  const canNativeSchedule = leadMs >= TEN_MINUTES_MS && leadMs <= TWENTY_NINE_DAYS_MS;
  const description = combineCaptionWithAttribution(input.caption, input.attributionText, 2200);
  const cleanTitle = input.title?.trim().slice(0, 255);

  return {
    upload_phase: "finish",
    video_id: input.videoId,
    video_state: canNativeSchedule ? "SCHEDULED" : "PUBLISHED",
    ...(canNativeSchedule
      ? { scheduled_publish_time: Math.floor(input.scheduledAt.getTime() / 1000) }
      : {}),
    ...(cleanTitle ? { title: cleanTitle } : {}),
    description,
  };
}

export function buildFacebookPageVideoFinishParams(
  input: {
    uploadSessionId: string;
    title?: string | null;
    caption: string;
    attributionText?: string | null;
    scheduledAt: Date;
  },
  nowMs = Date.now()
): {
  upload_phase: "finish";
  upload_session_id: string;
  published: boolean;
  scheduled_publish_time?: number;
  title?: string;
  description: string;
} {
  const leadMs = input.scheduledAt.getTime() - nowMs;
  const canNativeSchedule = leadMs >= TEN_MINUTES_MS && leadMs <= ONE_EIGHTY_DAYS_MS;
  const description = combineCaptionWithAttribution(input.caption, input.attributionText, 5000);
  const cleanTitle = input.title?.trim().slice(0, 255);

  return {
    upload_phase: "finish",
    upload_session_id: input.uploadSessionId,
    published: !canNativeSchedule,
    ...(canNativeSchedule
      ? { scheduled_publish_time: Math.floor(input.scheduledAt.getTime() / 1000) }
      : {}),
    ...(cleanTitle ? { title: cleanTitle } : {}),
    description,
  };
}

export type SavedPageVideoSession = {
  mode: "VIDEO";
  uploadSessionId: string;
  videoId: string;
  startOffset: number;
  endOffset: number;
  fileSize: number;
};

export function parseSavedPageVideoSession(
  raw: string | null | undefined,
  expectedFileSize: number
): SavedPageVideoSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedPageVideoSession>;
    if (
      parsed.mode === "VIDEO" &&
      typeof parsed.uploadSessionId === "string" &&
      parsed.uploadSessionId &&
      typeof parsed.videoId === "string" &&
      parsed.videoId &&
      typeof parsed.startOffset === "number" &&
      typeof parsed.endOffset === "number" &&
      parsed.fileSize === expectedFileSize &&
      parsed.startOffset >= 0 &&
      parsed.startOffset <= expectedFileSize &&
      parsed.endOffset >= parsed.startOffset
    ) {
      return {
        mode: "VIDEO",
        uploadSessionId: parsed.uploadSessionId,
        videoId: parsed.videoId,
        startOffset: parsed.startOffset,
        endOffset: parsed.endOffset,
        fileSize: parsed.fileSize,
      };
    }
  } catch {
    // ignore non-JSON session strings
  }
  return null;
}

type SavedReelSession = {
  mode: "REELS";
  videoId: string;
  uploadUrl: string;
};

function parseSavedReelSession(raw: string | null | undefined): SavedReelSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedReelSession>;
    if (parsed.mode === "REELS" && parsed.videoId && parsed.uploadUrl) {
      return { mode: "REELS", videoId: parsed.videoId, uploadUrl: parsed.uploadUrl };
    }
  } catch {
    // ignore non-JSON session strings
  }
  return null;
}

async function publishFacebookReel(opts: {
  input: PublishInput;
  pageId: string;
  accessToken: string;
  graphVersion: string;
  fileSize: number;
  savedContainerId: string | null;
}): Promise<PublishResult> {
  const { input, pageId, accessToken, graphVersion, fileSize } = opts;
  const endpoint = `https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`;

  const emitProgress = async (
    stage: "INITIALIZING" | "UPLOADING_VIDEO" | "FINALIZING",
    bytesUploaded: number,
    bytesPerSec: number,
    percent: number
  ) => {
    await input.onProgress?.({
      jobId: input.jobId,
      stage,
      bytesUploaded,
      totalBytes: fileSize,
      bytesPerSec,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      updatedAt: new Date().toISOString(),
    });
  };

  await emitProgress("INITIALIZING", 0, 0, 2);

  let session = parseSavedReelSession(opts.savedContainerId);
  let startOffset = 0;
  let uploadComplete = false;

  if (session) {
    const probe = await probeMetaRuploadProgress({
      nodeId: session.videoId,
      accessToken,
      graphVersion,
    });
    if (probe.expired) {
      session = null;
      await prisma.publishJob
        .update({
          where: { id: input.jobId },
          data: { remoteContainerId: null },
        })
        .catch(() => null);
    } else {
      startOffset = probe.bytesTransferred;
      uploadComplete = probe.uploadComplete;
    }
  }

  if (!session) {
    const startRes = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "start",
        access_token: accessToken,
      }),
    });
    const startData = (await startRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
      video_id?: string;
      upload_url?: string;
    };
    if (!startRes.ok || !startData.video_id || !startData.upload_url) {
      const classified = classifyMetaGraphError(startRes.status, startData);
      if (classified.isAuthExpired && input.accountId) {
        await markMetaAccountReauthRequired(input.accountId);
      }
      throwMetaGraphError(startRes.status, startData, "Facebook Reels start phase failed");
    }

    session = {
      mode: "REELS",
      videoId: startData.video_id,
      uploadUrl: startData.upload_url,
    };

    await prisma.publishJob
      .update({
        where: { id: input.jobId },
        data: { remoteContainerId: JSON.stringify(session) },
      })
      .catch(() => null);
  }

  if (!uploadComplete) {
    try {
      await uploadFileToMetaRupload({
        uploadUrl: session.uploadUrl,
        filePath: input.filePath,
        totalBytes: fileSize,
        startOffset,
        accessToken,
        onProgress: (bytesUploaded, bytesPerSec) => {
          const pct = fileSize > 0 ? 5 + (bytesUploaded / fileSize) * 85 : 90;
          return emitProgress("UPLOADING_VIDEO", bytesUploaded, bytesPerSec, pct);
        },
      });
    } catch (err) {
      // Clear stale saved session on 404/410 or offset mismatch so the next retry creates a fresh session
      const code = err instanceof Error && "code" in err ? String(err.code) : "";
      const httpStatus =
        err instanceof Error && "httpStatus" in err ? Number(err.httpStatus) : 0;
      if (
        httpStatus === 404 ||
        httpStatus === 410 ||
        code === "META_RUPLOAD_OFFSETINVALIDERROR"
      ) {
        await prisma.publishJob
          .update({
            where: { id: input.jobId },
            data: { remoteContainerId: null },
          })
          .catch(() => null);
      }
      throw err;
    }
  }

  await emitProgress("FINALIZING", fileSize, 0, 94);

  const finishParams = buildFacebookReelFinishParams({
    videoId: session.videoId,
    title: input.title,
    caption: input.caption,
    attributionText: input.attributionText,
    scheduledAt: input.scheduledAt,
  });

  const finishRes = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...finishParams,
      access_token: accessToken,
    }),
  });
  const finishData = (await finishRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
    success?: boolean;
  };
  if (!finishRes.ok || finishData.error) {
    const classified = classifyMetaGraphError(finishRes.status, finishData);
    if (classified.isAuthExpired && input.accountId) {
      await markMetaAccountReauthRequired(input.accountId);
    }
    throwMetaGraphError(finishRes.status, finishData, "Facebook Reels finish phase failed");
  }

  await emitProgress("FINALIZING", fileSize, 0, 100);

  return {
    status: finishParams.video_state === "SCHEDULED" ? "PLATFORM_SCHEDULED" : "PUBLISHED",
    remoteId: session.videoId,
    remoteContainerId: JSON.stringify(session),
    remoteUrl: `https://www.facebook.com/reel/${session.videoId}`,
    message:
      finishParams.video_state === "SCHEDULED"
        ? `Scheduled natively as Facebook Reel (${session.videoId}).`
        : `Published as Facebook Reel (${session.videoId}).`,
  };
}

async function publishFacebookPageVideo(opts: {
  input: PublishInput;
  pageId: string;
  accessToken: string;
  graphVersion: string;
  fileSize: number;
  savedContainerId: string | null;
}): Promise<PublishResult> {
  const { input, pageId, accessToken, graphVersion, fileSize } = opts;
  const endpoint = `https://graph.facebook.com/${graphVersion}/${pageId}/videos`;

  const emitProgress = async (
    stage: "INITIALIZING" | "UPLOADING_VIDEO" | "FINALIZING",
    bytesUploaded: number,
    bytesPerSec: number,
    percent: number
  ) => {
    await input.onProgress?.({
      jobId: input.jobId,
      stage,
      bytesUploaded,
      totalBytes: fileSize,
      bytesPerSec,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      updatedAt: new Date().toISOString(),
    });
  };

  await emitProgress("INITIALIZING", 0, 0, 2);

  const persistSession = async (session: SavedPageVideoSession | null) => {
    await prisma.publishJob
      .update({
        where: { id: input.jobId },
        data: { remoteContainerId: session ? JSON.stringify(session) : null },
      })
      .catch(() => null);
  };

  // Step 1: resume existing chunked upload session or start a new one
  const saved = parseSavedPageVideoSession(opts.savedContainerId, fileSize);
  let uploadSessionId: string;
  let videoId: string;
  let startOffset: number;
  let endOffset: number;

  if (saved) {
    uploadSessionId = saved.uploadSessionId;
    videoId = saved.videoId;
    startOffset = saved.startOffset;
    endOffset = saved.endOffset;
  } else {
    const startForm = new FormData();
    startForm.set("access_token", accessToken);
    startForm.set("upload_phase", "start");
    startForm.set("file_size", String(fileSize));

    const startRes = await fetchWithTimeout(endpoint, { method: "POST", body: startForm });
    const startData = (await startRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
      upload_session_id?: string;
      video_id?: string;
      start_offset?: string | number;
      end_offset?: string | number;
    };
    if (!startRes.ok || !startData.upload_session_id || !startData.video_id) {
      const classified = classifyMetaGraphError(startRes.status, startData);
      if (classified.isAuthExpired && input.accountId) {
        await markMetaAccountReauthRequired(input.accountId);
      }
      throwMetaGraphError(startRes.status, startData, "Facebook Page Video start phase failed");
    }

    uploadSessionId = startData.upload_session_id;
    videoId = startData.video_id;
    startOffset = Number(startData.start_offset ?? 0);
    endOffset = Number(startData.end_offset ?? fileSize);

    await persistSession({
      mode: "VIDEO",
      uploadSessionId,
      videoId,
      startOffset,
      endOffset,
      fileSize,
    });
  }

  // Step 2: transfer chunks strictly following Meta's [start_offset, end_offset)
  const fd = fs.openSync(/*turbopackIgnore: true*/ input.filePath, "r");
  const transferStartedAt = Date.now();
  let bytesSentThisAttempt = 0;

  try {
    while (startOffset < endOffset && startOffset < fileSize) {
      const chunkLen = Math.min(endOffset - startOffset, fileSize - startOffset);
      const buffer = Buffer.allocUnsafe(chunkLen);
      const { bytesRead } = await new Promise<{ bytesRead: number }>((resolve, reject) => {
        fs.read(fd, buffer, 0, chunkLen, startOffset, (err, read) => {
          if (err) reject(err);
          else resolve({ bytesRead: read });
        });
      });

      const slice = bytesRead === chunkLen ? buffer : buffer.subarray(0, bytesRead);
      const transferForm = new FormData();
      transferForm.set("access_token", accessToken);
      transferForm.set("upload_phase", "transfer");
      transferForm.set("upload_session_id", uploadSessionId);
      transferForm.set("start_offset", String(startOffset));
      transferForm.set(
        "video_file_chunk",
        new Blob([slice], { type: "video/mp4" }),
        "chunk.mp4"
      );

      const transferRes = await fetchWithTimeout(
        endpoint,
        { method: "POST", body: transferForm },
        UPLOAD_CHUNK_TIMEOUT_MS
      );
      const transferData = (await transferRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
        start_offset?: string | number;
        end_offset?: string | number;
      };
      if (!transferRes.ok || transferData.error) {
        const classified = classifyMetaGraphError(transferRes.status, transferData);
        if (classified.isAuthExpired && input.accountId) {
          await markMetaAccountReauthRequired(input.accountId);
        }
        const msgLower = classified.message.toLowerCase();
        if (
          transferRes.status === 404 ||
          msgLower.includes("session") ||
          msgLower.includes("expired") ||
          msgLower.includes("offset")
        ) {
          await persistSession(null);
        }
        throwMetaGraphError(
          transferRes.status,
          transferData,
          "Facebook Page Video transfer chunk failed"
        );
      }

      bytesSentThisAttempt += bytesRead;
      startOffset = Number(transferData.start_offset ?? startOffset + bytesRead);
      endOffset = Number(transferData.end_offset ?? startOffset);

      await persistSession({
        mode: "VIDEO",
        uploadSessionId,
        videoId,
        startOffset,
        endOffset,
        fileSize,
      });

      const elapsedSec = Math.max(0.1, (Date.now() - transferStartedAt) / 1000);
      const speed = bytesSentThisAttempt / elapsedSec;
      const pct = fileSize > 0 ? 5 + (startOffset / fileSize) * 85 : 90;
      await emitProgress("UPLOADING_VIDEO", startOffset, speed, pct);
    }
  } finally {
    fs.closeSync(fd);
  }

  // Step 3: finish & publish or schedule (with optional custom thumbnail)
  await emitProgress("FINALIZING", fileSize, 0, 94);

  const finishParams = buildFacebookPageVideoFinishParams({
    uploadSessionId,
    title: input.title,
    caption: input.caption,
    attributionText: input.attributionText,
    scheduledAt: input.scheduledAt,
  });

  const finishForm = new FormData();
  finishForm.set("access_token", accessToken);
  finishForm.set("upload_phase", "finish");
  finishForm.set("upload_session_id", finishParams.upload_session_id);
  finishForm.set("published", finishParams.published ? "true" : "false");
  finishForm.set("description", finishParams.description);
  if (finishParams.title) {
    finishForm.set("title", finishParams.title);
  }
  if (finishParams.scheduled_publish_time != null) {
    finishForm.set("scheduled_publish_time", String(finishParams.scheduled_publish_time));
  }

  let thumbAttached = false;
  const thumbCandidate =
    input.width != null && input.height != null && input.width > input.height
      ? input.thumbnail16x9Path || input.thumbnail9x16Path
      : input.thumbnail9x16Path || input.thumbnail16x9Path;
  if (
    input.platformOptions.uploadThumbnail !== false &&
    thumbCandidate &&
    fs.existsSync(/*turbopackIgnore: true*/ thumbCandidate)
  ) {
    const ext = path.extname(thumbCandidate).toLowerCase();
    if (ext === ".jpg" || ext === ".jpeg" || ext === ".png") {
      const thumbBuf = fs.readFileSync(/*turbopackIgnore: true*/ thumbCandidate);
      if (thumbBuf.length > 0 && thumbBuf.length <= 10 * 1024 * 1024) {
        const mime = ext === ".png" ? "image/png" : "image/jpeg";
        finishForm.set("thumb", new Blob([thumbBuf], { type: mime }), path.basename(thumbCandidate));
        thumbAttached = true;
      }
    }
  }

  const finishRes = await fetchWithTimeout(endpoint, { method: "POST", body: finishForm });
  const finishData = (await finishRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
    success?: boolean;
  };
  if (!finishRes.ok || finishData.error) {
    const classified = classifyMetaGraphError(finishRes.status, finishData);
    if (classified.isAuthExpired && input.accountId) {
      await markMetaAccountReauthRequired(input.accountId);
    }
    throwMetaGraphError(finishRes.status, finishData, "Facebook Page Video finish phase failed");
  }

  await persistSession(null);
  await emitProgress("FINALIZING", fileSize, 0, 100);

  return {
    status: finishParams.published ? "PUBLISHED" : "PLATFORM_SCHEDULED",
    remoteId: videoId,
    remoteContainerId: uploadSessionId,
    remoteUrl: `https://www.facebook.com/${pageId}/videos/${videoId}`,
    message: finishParams.published
      ? `Published as Facebook Page Video (${videoId})${thumbAttached ? " with custom thumbnail" : ""}.`
      : `Scheduled natively as Facebook Page Video (${videoId})${thumbAttached ? " with custom thumbnail" : ""}.`,
  };
}

export async function updateFacebookVideoMetadata(opts: {
  videoId: string;
  accessToken: string;
  graphVersion: string;
  title?: string | null;
  description: string;
  attributionText?: string | null;
  accountId?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const endpoint = `https://graph.facebook.com/${opts.graphVersion}/${encodeURIComponent(opts.videoId)}`;
  const body = new URLSearchParams();
  body.set("access_token", opts.accessToken);
  body.set(
    "description",
    combineCaptionWithAttribution(opts.description, opts.attributionText, 5000)
  );
  const cleanTitle = opts.title?.trim().slice(0, 255);
  if (cleanTitle) {
    body.set("title", cleanTitle);
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    undefined,
    fetchImpl
  );
  const data = (await res.json().catch(() => ({}))) as MetaGraphErrorPayload & {
    success?: boolean;
  };
  if (!res.ok || data.error) {
    const classified = classifyMetaGraphError(res.status, data);
    if (classified.isAuthExpired && opts.accountId) {
      await markMetaAccountReauthRequired(opts.accountId);
    }
    throwMetaGraphError(res.status, data, "Facebook metadata update failed");
  }
}

export async function syncFacebookScheduledJobs(): Promise<{
  checked: number;
  updatedToPublished: number;
  updatedSchedule: number;
}> {
  const scheduledJobs = await prisma.publishJob.findMany({
    where: {
      platform: "FACEBOOK",
      status: "PLATFORM_SCHEDULED",
      remotePostId: { not: null },
      accountId: { not: null },
    },
    select: {
      id: true,
      accountId: true,
      remotePostId: true,
      scheduledAtUtc: true,
    },
  });

  if (scheduledJobs.length === 0) {
    return { checked: 0, updatedToPublished: 0, updatedSchedule: 0 };
  }

  const env = getEnv();
  let checked = 0;
  let updatedToPublished = 0;
  let updatedSchedule = 0;

  for (const job of scheduledJobs) {
    if (!job.accountId || !job.remotePostId) continue;
    try {
      const { accessToken } = await getValidMetaAccountToken(job.accountId, "FACEBOOK");
      const url = new URL(
        `https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/${job.remotePostId}`
      );
      url.searchParams.set("fields", "published,created_time,status,scheduled_publish_time");
      url.searchParams.set("access_token", accessToken);
      const res = await fetchWithTimeout(url.toString());
      if (!res.ok) continue;
      checked += 1;
      const data = (await res.json().catch(() => ({}))) as {
        published?: boolean;
        created_time?: string;
        // Graph returns this as an ISO string (not epoch seconds) for scheduled videos.
        scheduled_publish_time?: number | string;
        status?: { video_status?: string };
      };
      // Pull back schedule edits made in Meta Business Suite: the remote
      // scheduled_publish_time wins over the compose-time value we stored.
      const remoteScheduledMs =
        typeof data.scheduled_publish_time === "string"
          ? Date.parse(data.scheduled_publish_time)
          : typeof data.scheduled_publish_time === "number"
            ? data.scheduled_publish_time * 1000
            : NaN;
      if (
        data.published !== true &&
        Number.isFinite(remoteScheduledMs) &&
        Math.abs(remoteScheduledMs - job.scheduledAtUtc.getTime()) > 1000
      ) {
        await prisma.publishJob.update({
          where: { id: job.id },
          data: { scheduledAtUtc: new Date(remoteScheduledMs) },
        });
        updatedSchedule += 1;
      }
      if (data.published === true || data.status?.video_status === "ready") {
        // Only mark published if published flag is explicitly true or scheduled slot has passed
        if (data.published === true || job.scheduledAtUtc.getTime() <= Date.now()) {
          await prisma.publishJob.update({
            where: { id: job.id },
            data: { status: "PUBLISHED" },
          });
          updatedToPublished += 1;
        }
      }
    } catch (err) {
      console.error(`[facebook] Failed to reconcile scheduled job ${job.id}:`, err);
    }
  }

  return { checked, updatedToPublished, updatedSchedule };
}

/**
 * Moves an already-scheduled (unpublished) Facebook video to a new publish
 * time via Graph API. Returns false when the platform rejects the update.
 */
export async function rescheduleFacebookScheduledVideo(opts: {
  accountId: string;
  remotePostId: string;
  scheduledAtUtc: Date;
}): Promise<boolean> {
  const { accessToken } = await getValidMetaAccountToken(opts.accountId, "FACEBOOK");
  const env = getEnv();
  const url = new URL(
    `https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/${encodeURIComponent(opts.remotePostId)}`
  );
  url.searchParams.set("published", "false");
  url.searchParams.set(
    "scheduled_publish_time",
    String(Math.floor(opts.scheduledAtUtc.getTime() / 1000))
  );
  url.searchParams.set("access_token", accessToken);
  const res = await fetchWithTimeout(url.toString(), { method: "POST" });
  return res.ok;
}

export const facebookAdapter: PlatformAdapter = {
  platform: "FACEBOOK",

  validate(input: PublishInput) {
    return validateForPlatform({
      platform: "FACEBOOK",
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
    const issues = this.validate(input).filter((i) => i.level === "error");
    if (issues.length > 0) {
      throw new PlatformApiError({
        message: issues.map((i) => i.message).join(" "),
        code: "VALIDATION_ERROR",
        retryable: false,
      });
    }
    if (!input.accountId) {
      throw new PlatformApiError({
        message: "Facebook job has no connected Page. Connect Meta in Accounts first.",
        code: "NO_CONNECTED_ACCOUNT",
        retryable: false,
      });
    }

    const { accessToken, platformAccountId: pageId } = await getValidMetaAccountToken(
      input.accountId,
      "FACEBOOK"
    );
    const stat = fs.statSync(/*turbopackIgnore: true*/ input.filePath);
    const graphVersion = getEnv().META_GRAPH_API_VERSION;
    const postMode = (input.platformOptions.postMode as string | undefined) ?? "REELS";

    const jobRow = await prisma.publishJob.findUnique({
      where: { id: input.jobId },
      select: { remoteContainerId: true },
    });

    if (postMode === "VIDEO") {
      return publishFacebookPageVideo({
        input,
        pageId,
        accessToken,
        graphVersion,
        fileSize: stat.size,
        savedContainerId: jobRow?.remoteContainerId ?? null,
      });
    }

    return publishFacebookReel({
      input,
      pageId,
      accessToken,
      graphVersion,
      fileSize: stat.size,
      savedContainerId: jobRow?.remoteContainerId ?? null,
    });
  },
};
