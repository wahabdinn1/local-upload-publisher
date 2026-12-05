import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveVideoMediaFilePath } from "@/features/hubz-importer/scanner";
import { getEnv } from "@/lib/env";
import { DEFAULT_API_TIMEOUT_MS, fetchWithTimeout } from "@/lib/http";
import { getValidMetaAccountToken, markMetaAccountReauthRequired } from "@/lib/oauth/meta";
import { prisma } from "@/lib/prisma";
import {
  classifyMetaGraphError,
  type MetaGraphErrorPayload,
  uploadFileToMetaRupload,
} from "../platforms/meta-common";

const execFileAsync = promisify(execFile);

export const FB_STORY_DEFAULT_DELAY_MS = 5 * 60 * 1000;
export const FB_STORY_DEFAULT_MAX_DURATION_SEC = 30;

export type FbStoryOutcome = {
  status: "POSTED" | "SKIPPED" | "FAILED";
  storyId?: string;
  reason?: string;
};

export type AutoFbStoryCandidate = {
  platform: string;
  status: string;
  updatedAt: Date;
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

export function shouldPostAutoFbStory(
  job: AutoFbStoryCandidate,
  nowMs = Date.now()
): boolean {
  if (job.platform !== "FACEBOOK") return false;
  if (job.status !== "PUBLISHED") return false;

  const opts = parseOptions(job.platformOptionsJson);
  if (opts.autoPostFbStory !== true) return false;
  if (
    opts.fbStoryStatus === "POSTED" ||
    opts.fbStoryStatus === "SKIPPED" ||
    opts.fbStoryStatus === "FAILED"
  ) {
    return false;
  }

  const delayMin =
    typeof opts.fbStoryDelayMinutes === "number" &&
    Number.isFinite(opts.fbStoryDelayMinutes) &&
    opts.fbStoryDelayMinutes >= 0
      ? opts.fbStoryDelayMinutes
      : FB_STORY_DEFAULT_DELAY_MS / 60_000;
  const delayMs = delayMin * 60 * 1000;
  const publishedAnchorMs =
    typeof opts.fbStoryAnchorAt === "string" && Number.isFinite(Date.parse(opts.fbStoryAnchorAt))
      ? Date.parse(opts.fbStoryAnchorAt)
      : job.updatedAt.getTime();

  return nowMs - publishedAnchorMs >= delayMs;
}

export function buildFacebookStoryFfmpegArgs(
  inputPath: string,
  outputPath: string,
  maxDurationSec = FB_STORY_DEFAULT_MAX_DURATION_SEC,
  opts?: { isLandscape?: boolean; startOffsetSec?: number }
): string[] {
  const clampedSec = Math.max(3, Math.min(58, Math.round(maxDurationSec)));
  const fadeStartSec = Math.max(0, clampedSec - 1.5);
  const startOffset =
    opts?.startOffsetSec != null && Number.isFinite(opts.startOffsetSec) && opts.startOffsetSec > 0
      ? Math.floor(opts.startOffsetSec)
      : 0;

  const videoFilterArgs = opts?.isLandscape
    ? [
        "-filter_complex",
        "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];[0:v]scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v]",
        "-map",
        "[v]",
        "-map",
        "0:a?",
      ]
    : [
        "-vf",
        "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p",
      ];

  return [
    "-y",
    "-loglevel",
    "error",
    ...(startOffset > 0 ? ["-ss", String(startOffset)] : []),
    "-i",
    inputPath,
    "-t",
    String(clampedSec),
    ...videoFilterArgs,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-maxrate",
    "5000k",
    "-bufsize",
    "10000k",
    "-profile:v",
    "high",
    "-level",
    "4.2",
    "-g",
    "60",
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-af",
    `afade=t=out:st=${fadeStartSec}:d=1.5`,
    "-shortest",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

async function prepareFacebookStoryClip(
  inputPath: string,
  durationMs: number | null | undefined,
  maxDurationSec = FB_STORY_DEFAULT_MAX_DURATION_SEC,
  opts?: { isLandscape?: boolean; startOffsetSec?: number }
): Promise<{ uploadPath: string; uploadSizeBytes: number; cleanupPath: string | null }> {
  const stat = fs.statSync(/*turbopackIgnore: true*/ inputPath);
  const startOffset =
    opts?.startOffsetSec != null && Number.isFinite(opts.startOffsetSec) && opts.startOffsetSec > 0
      ? Math.floor(opts.startOffsetSec)
      : 0;
  if (
    !opts?.isLandscape &&
    startOffset === 0 &&
    durationMs != null &&
    durationMs > 0 &&
    durationMs <= maxDurationSec * 1000
  ) {
    return {
      uploadPath: inputPath,
      uploadSizeBytes: stat.size,
      cleanupPath: null,
    };
  }

  const tmpOut = path.join(
    os.tmpdir(),
    `hubz-fb-story-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`
  );

  try {
    await execFileAsync(
      "ffmpeg",
      buildFacebookStoryFfmpegArgs(inputPath, tmpOut, maxDurationSec, {
        isLandscape: opts?.isLandscape,
        startOffsetSec: startOffset,
      }),
      { maxBuffer: 10 * 1024 * 1024 }
    );
    const outStat = fs.statSync(/*turbopackIgnore: true*/ tmpOut);
    return {
      uploadPath: tmpOut,
      uploadSizeBytes: outStat.size,
      cleanupPath: tmpOut,
    };
  } catch (err) {
    fs.rmSync(/*turbopackIgnore: true*/ tmpOut, { force: true });
    throw err;
  }
}

export async function publishFacebookVideoStory(opts: {
  pageId: string;
  accessToken: string;
  graphVersion: string;
  filePath: string;
  fileSizeBytes: number;
  accountId?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<FbStoryOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const endpoint = `https://graph.facebook.com/${opts.graphVersion}/${encodeURIComponent(opts.pageId)}/video_stories`;

  // Step 1: start upload session
  const startRes = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "start",
        access_token: opts.accessToken,
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  const startData = (await startRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
    video_id?: string;
    upload_url?: string;
  };
  if (!startRes.ok || !startData.video_id || !startData.upload_url) {
    const classified = classifyMetaGraphError(startRes.status, startData);
    if (classified.isAuthExpired && opts.accountId) {
      await markMetaAccountReauthRequired(opts.accountId);
    }
    return {
      status: "FAILED",
      reason: `Facebook Story start phase failed: ${classified.message}`,
    };
  }

  // Step 2: upload binary clip via rupload
  try {
    await uploadFileToMetaRupload({
      uploadUrl: startData.upload_url,
      filePath: opts.filePath,
      totalBytes: opts.fileSizeBytes,
      startOffset: 0,
      accessToken: opts.accessToken,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    });
  } catch (err) {
    return {
      status: "FAILED",
      reason: `Facebook Story binary upload failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // Step 3: finish and publish Story immediately
  const finishRes = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "finish",
        video_id: startData.video_id,
        access_token: opts.accessToken,
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  const finishData = (await finishRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
    success?: boolean;
    post_id?: string;
  };
  if (!finishRes.ok || finishData.error) {
    const classified = classifyMetaGraphError(finishRes.status, finishData);
    if (classified.isAuthExpired && opts.accountId) {
      await markMetaAccountReauthRequired(opts.accountId);
    }
    return {
      status: "FAILED",
      reason: `Facebook Story finish phase failed: ${classified.message}`,
    };
  }

  return {
    status: "POSTED",
    storyId: finishData.post_id ?? startData.video_id,
  };
}

async function saveFbStoryOutcome(
  jobId: string,
  currentOptionsJson: string,
  outcome: FbStoryOutcome,
  durationMs: number
) {
  const opts = parseOptions(currentOptionsJson);
  const nextOpts: Record<string, unknown> = {
    ...opts,
    fbStoryStatus: outcome.status,
    fbStoryPostedAt: new Date().toISOString(),
    ...(outcome.storyId ? { fbStoryId: outcome.storyId } : {}),
    ...(outcome.reason ? { fbStoryError: outcome.reason } : { fbStoryError: undefined }),
  };

  await prisma.$transaction([
    prisma.publishJob.update({
      where: { id: jobId },
      data: { platformOptionsJson: JSON.stringify(nextOpts) },
    }),
    prisma.publishAttempt.create({
      data: {
        jobId,
        stage: "STORY",
        status: outcome.status === "POSTED" ? "SUCCESS" : outcome.status,
        durationMs,
        sanitizedResponse:
          outcome.status === "POSTED"
            ? `Facebook Story posted (${outcome.storyId ?? "ok"})`
            : outcome.reason ?? outcome.status,
        errorCode:
          outcome.status === "FAILED"
            ? "FB_STORY_FAILED"
            : outcome.status === "SKIPPED"
              ? "FB_STORY_SKIPPED"
              : null,
        errorMessage: outcome.status === "POSTED" ? null : (outcome.reason ?? null),
      },
    }),
  ]);
}

export async function processPendingAutoFbStories(nowMs = Date.now()): Promise<{
  checked: number;
  posted: number;
  skipped: number;
  failed: number;
}> {
  const candidates = await prisma.publishJob.findMany({
    where: {
      platform: "FACEBOOK",
      status: "PUBLISHED",
      platformOptionsJson: { contains: '"autoPostFbStory":true' },
    },
    include: {
      video: {
        select: {
          storagePath: true,
          sourceProjectSlug: true,
          originalName: true,
          durationMs: true,
          width: true,
          height: true,
        },
      },
    },
    orderBy: { updatedAt: "asc" },
    take: 10,
  });

  let checked = 0;
  let posted = 0;
  let skipped = 0;
  let failed = 0;

  const env = getEnv();

  for (const job of candidates) {
    if (!shouldPostAutoFbStory(job, nowMs)) continue;
    checked += 1;
    const startedAt = Date.now();
    const opts = parseOptions(job.platformOptionsJson);
    const maxDurationSec =
      typeof opts.fbStoryMaxDurationSec === "number" &&
      Number.isFinite(opts.fbStoryMaxDurationSec)
        ? opts.fbStoryMaxDurationSec
        : FB_STORY_DEFAULT_MAX_DURATION_SEC;

    let outcome: FbStoryOutcome;
    let cleanupPath: string | null = null;
    try {
      const accountId =
        job.accountId ??
        (
          await prisma.connectedAccount.findFirst({
            where: { platform: "FACEBOOK", status: "CONNECTED" },
            orderBy: { updatedAt: "desc" },
            select: { id: true },
          })
        )?.id ??
        null;

      if (!accountId) {
        outcome = {
          status: "SKIPPED",
          reason: "No connected Facebook Page found for auto-Story.",
        };
      } else {
        const sourcePath = resolveVideoMediaFilePath(
          job.video.storagePath,
          job.video.sourceProjectSlug
        );
        if (!sourcePath || !fs.existsSync(/*turbopackIgnore: true*/ sourcePath)) {
          outcome = {
            status: "SKIPPED",
            reason: `Source MP4 not found for "${job.video.sourceProjectSlug ?? job.video.originalName}".`,
          };
        } else {
          const durationSec = job.video.durationMs ? job.video.durationMs / 1000 : null;
          const rawStartOffset =
            typeof opts.fbStoryStartOffsetSec === "number" &&
            Number.isFinite(opts.fbStoryStartOffsetSec) &&
            opts.fbStoryStartOffsetSec > 0
              ? opts.fbStoryStartOffsetSec
              : 0;
          const startOffsetSec =
            durationSec != null && rawStartOffset > Math.max(0, durationSec - 5)
              ? Math.max(0, Math.floor(durationSec - 5))
              : rawStartOffset;
          const isLandscape =
            job.video.width != null &&
            job.video.height != null &&
            job.video.width > job.video.height;

          const prepared = await prepareFacebookStoryClip(
            sourcePath,
            job.video.durationMs,
            maxDurationSec,
            { isLandscape, startOffsetSec }
          );
          cleanupPath = prepared.cleanupPath;
          const { accessToken, platformAccountId: pageId } = await getValidMetaAccountToken(
            accountId,
            "FACEBOOK"
          );
          outcome = await publishFacebookVideoStory({
            pageId,
            accessToken,
            graphVersion: env.META_GRAPH_API_VERSION,
            filePath: prepared.uploadPath,
            fileSizeBytes: prepared.uploadSizeBytes,
            accountId,
          });
        }
      }
    } catch (err) {
      outcome = {
        status: "FAILED",
        reason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (cleanupPath) {
        fs.rmSync(/*turbopackIgnore: true*/ cleanupPath, { force: true });
      }
    }

    await saveFbStoryOutcome(
      job.id,
      job.platformOptionsJson,
      outcome,
      Date.now() - startedAt
    ).catch((err) => {
      console.error(`[fb-story] Failed to save outcome for job ${job.id}:`, err);
    });

    if (outcome.status === "POSTED") {
      posted += 1;
      console.log(`[worker] Auto-Story posted for Facebook job ${job.id} (${outcome.storyId ?? "ok"})`);
    } else if (outcome.status === "SKIPPED") {
      skipped += 1;
    } else {
      failed += 1;
      console.warn(`[worker] Auto-Story failed for Facebook job ${job.id}: ${outcome.reason}`);
    }
  }

  return { checked, posted, skipped, failed };
}
