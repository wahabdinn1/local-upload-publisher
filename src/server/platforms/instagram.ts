import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { signMediaAsset } from "@/lib/crypto";
import { getEnv, getMediaRoot } from "@/lib/env";
import { DEFAULT_API_TIMEOUT_MS, fetchWithTimeout } from "@/lib/http";
import { getValidMetaAccountToken, markMetaAccountReauthRequired } from "@/lib/oauth/meta";
import { prisma } from "@/lib/prisma";
import { probePublicTunnelHealth } from "@/worker/tunnel";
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

const execFileAsync = promisify(execFile);

// rupload.facebook.com/ig-api-upload enforces a strict ~30s per-request edge timeout
// (upload + synchronous ingest combined). Cap adaptive direct uploads at 10 MB (~8s transfer)
// and automatically step down to 3.8 MB if Meta returns ProcessingFailedError.
const MAX_IG_RUPLOAD_DIRECT_BYTES = 4.2 * 1024 * 1024;
const TARGET_IG_RUPLOAD_BYTES = 3.8 * 1024 * 1024;
const MAX_IG_RUPLOAD_ADAPTIVE_BYTES = 10 * 1024 * 1024;
// Keep tunnel HD derivatives <= ~25 MB so Meta's video_url crawler completes cleanly
// even over ~0.5 MB/s (4 Mbps) home upload links while preserving full 1080x1920 resolution.
const TARGET_IG_TUNNEL_HD_BYTES = 25 * 1024 * 1024;

export type InstagramStreamProbe = {
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  videoPixFmt?: string | null;
  videoCodec?: string | null;
  videoBitrate?: number | null;
  videoDurationSec?: number | null;
  colorRange?: string | null;
  colorSpace?: string | null;
  audioCodec?: string | null;
  audioBitrate?: number | null;
  audioSampleRate?: number | null;
  audioDurationSec?: number | null;
};

const MAX_IG_TUNNEL_SWEETSPOT_VIDEO_BITRATE = 8_000_000;

export function needsInstagramTunnelHdNormalization(probe: InstagramStreamProbe): boolean {
  if (probe.videoCodec && probe.videoCodec.toLowerCase() !== "h264") return true;
  if (probe.videoPixFmt && probe.videoPixFmt.toLowerCase() !== "yuv420p") return true;
  if (probe.colorRange && probe.colorRange.toLowerCase() === "pc") return true;
  if (
    probe.colorSpace &&
    probe.colorSpace.toLowerCase() !== "bt709" &&
    probe.colorSpace.toLowerCase() !== "unknown"
  ) {
    return true;
  }
  if (probe.videoBitrate && probe.videoBitrate > MAX_IG_TUNNEL_SWEETSPOT_VIDEO_BITRATE) {
    return true;
  }
  if (
    (probe.width != null && probe.width > 1080) ||
    (probe.height != null && probe.height > 1920)
  ) {
    return true;
  }
  if (probe.audioCodec && probe.audioCodec.toLowerCase() !== "aac") return true;
  if (probe.audioBitrate && probe.audioBitrate > 140_000) return true;
  if (probe.audioSampleRate && probe.audioSampleRate !== 48_000) return true;
  if (
    probe.videoDurationSec != null &&
    probe.audioDurationSec != null &&
    Math.abs(probe.videoDurationSec - probe.audioDurationSec) > 0.05
  ) {
    return true;
  }
  return false;
}

export function buildInstagramTunnelHdFfmpegArgs(
  inputPath: string,
  outputPath: string,
  durationMs?: number | null
): string[] {
  const durationSec =
    durationMs != null && Number.isFinite(durationMs) && durationMs > 0
      ? Math.max(5, durationMs / 1000)
      : 60;
  const totalBudgetKbps = Math.floor((TARGET_IG_TUNNEL_HD_BYTES * 8) / 1000 / durationSec);
  const videoMaxrateKbps = Math.max(1600, Math.min(4000, totalBudgetKbps - 128));
  const videoBufsizeKbps = videoMaxrateKbps * 2;
  const crf = durationSec > 75 ? 22 : 21;

  return [
    "-y",
    "-loglevel",
    "error",
    "-i",
    inputPath,
    "-vf",
    "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    String(crf),
    "-maxrate",
    `${videoMaxrateKbps}k`,
    "-bufsize",
    `${videoBufsizeKbps}k`,
    "-profile:v",
    "high",
    "-level",
    "4.2",
    "-g",
    "60",
    "-keyint_min",
    "60",
    "-sc_threshold",
    "0",
    "-x264-params",
    "open-gop=0",
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-shortest",
    "-movflags",
    "+faststart",
    "-use_editlist",
    "0",
    outputPath,
  ];
}

export function computeInstagramEncodingTarget(
  durationMs: number | null | undefined,
  measuredBytesPerSec?: number | null
): {
  videoMaxrateKbps: number;
  videoBufsizeKbps: number;
  audioBitrateKbps: number;
  crf: number;
  scaleFilter: string;
  resolutionLabel: "1080p" | "720p" | "540p";
  targetBytes: number;
} {
  const durationSec =
    durationMs != null && Number.isFinite(durationMs) && durationMs > 0
      ? Math.max(5, durationMs / 1000)
      : 60;

  // Target ~8 seconds of transfer on measured upload speed (leaving ~22s headroom for Meta ingest)
  const adaptiveBytes =
    measuredBytesPerSec != null &&
    Number.isFinite(measuredBytesPerSec) &&
    measuredBytesPerSec > 0
      ? Math.max(
          TARGET_IG_RUPLOAD_BYTES,
          Math.min(MAX_IG_RUPLOAD_ADAPTIVE_BYTES, Math.floor(measuredBytesPerSec * 8))
        )
      : TARGET_IG_RUPLOAD_BYTES;

  const totalBudgetKbps = Math.floor((adaptiveBytes * 8) / 1000 / durationSec);
  const audioBitrateKbps =
    totalBudgetKbps >= 1200 ? 128 : durationSec > 75 && totalBudgetKbps < 500 ? 64 : 96;
  const videoMaxrateKbps = Math.max(
    240,
    Math.min(4000, totalBudgetKbps - audioBitrateKbps)
  );

  let scaleFilter: string;
  let resolutionLabel: "1080p" | "720p" | "540p";
  let crf: number;
  if (videoMaxrateKbps >= 1400) {
    scaleFilter =
      "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p";
    resolutionLabel = "1080p";
    crf = videoMaxrateKbps >= 2500 ? 21 : 22;
  } else if (videoMaxrateKbps >= 360 && (durationSec <= 80 || videoMaxrateKbps >= 450)) {
    scaleFilter =
      "scale=720:1280:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p";
    resolutionLabel = "720p";
    crf = videoMaxrateKbps >= 800 ? 23 : 25;
  } else {
    scaleFilter =
      "scale=540:960:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p";
    resolutionLabel = "540p";
    crf = 26;
  }

  return {
    videoMaxrateKbps,
    videoBufsizeKbps: videoMaxrateKbps * 2,
    audioBitrateKbps,
    crf,
    scaleFilter,
    resolutionLabel,
    targetBytes: adaptiveBytes,
  };
}

export function needsInstagramNormalization(
  probe: InstagramStreamProbe,
  maxDirectBytes = MAX_IG_RUPLOAD_DIRECT_BYTES
): boolean {
  if (probe.sizeBytes > maxDirectBytes) return true;
  if (probe.videoCodec && probe.videoCodec.toLowerCase() !== "h264") return true;
  if (probe.videoPixFmt && probe.videoPixFmt.toLowerCase() !== "yuv420p") return true;
  if (probe.audioCodec && probe.audioCodec.toLowerCase() !== "aac") return true;
  if (probe.audioBitrate && probe.audioBitrate > 140_000) return true;
  if (
    probe.videoDurationSec != null &&
    probe.audioDurationSec != null &&
    Math.abs(probe.videoDurationSec - probe.audioDurationSec) > 0.05
  ) {
    return true;
  }
  return false;
}

async function probeMp4ForInstagram(
  filePath: string,
  sizeBytes: number
): Promise<InstagramStreamProbe> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_streams",
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        pix_fmt?: string;
        bit_rate?: string;
        duration?: string;
        color_range?: string;
        color_space?: string;
        sample_rate?: string;
      }>;
    };
    const v = parsed.streams?.find((s) => s.codec_type === "video");
    const a = parsed.streams?.find((s) => s.codec_type === "audio");
    return {
      sizeBytes,
      width: typeof v?.width === "number" ? v.width : null,
      height: typeof v?.height === "number" ? v.height : null,
      videoPixFmt: v?.pix_fmt ?? null,
      videoCodec: v?.codec_name ?? null,
      videoBitrate: v?.bit_rate ? Number(v.bit_rate) : null,
      videoDurationSec: v?.duration ? Number(v.duration) : null,
      colorRange: v?.color_range ?? null,
      colorSpace: v?.color_space ?? null,
      audioCodec: a?.codec_name ?? null,
      audioBitrate: a?.bit_rate ? Number(a.bit_rate) : null,
      audioSampleRate: a?.sample_rate ? Number(a.sample_rate) : null,
      audioDurationSec: a?.duration ? Number(a.duration) : null,
    };
  } catch {
    return { sizeBytes };
  }
}

async function readMeasuredUploadBytesPerSec(): Promise<number | null> {
  try {
    const row = await prisma.appSetting.findUnique({
      where: { key: "worker.lastUploadSpeed" },
    });
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as { bytesPerSec?: unknown };
    if (typeof parsed.bytesPerSec === "number" && Number.isFinite(parsed.bytesPerSec) && parsed.bytesPerSec > 0) {
      return parsed.bytesPerSec;
    }
  } catch {
    // ignore malformed speed setting
  }
  return null;
}

async function prepareInstagramUploadFile(
  inputPath: string,
  originalSizeBytes: number,
  durationMs: number | null | undefined,
  measuredBytesPerSec?: number | null
): Promise<{
  uploadPath: string;
  uploadSizeBytes: number;
  cleanupPath: string | null;
  resolutionLabel: string;
}> {
  const probe = await probeMp4ForInstagram(inputPath, originalSizeBytes);
  const effectiveDurationMs =
    durationMs ?? (probe.videoDurationSec ? probe.videoDurationSec * 1000 : null);
  const target = computeInstagramEncodingTarget(effectiveDurationMs, measuredBytesPerSec);
  const directLimitBytes = Math.round(target.targetBytes * 1.1);

  if (!needsInstagramNormalization(probe, directLimitBytes)) {
    return {
      uploadPath: inputPath,
      uploadSizeBytes: originalSizeBytes,
      cleanupPath: null,
      resolutionLabel: probe.width && probe.height ? `${probe.width}x${probe.height}` : "original",
    };
  }

  const tmpOut = path.join(
    os.tmpdir(),
    `hubz-ig-reel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`
  );

  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        inputPath,
        "-vf",
        target.scaleFilter,
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        String(target.crf),
        "-maxrate",
        `${target.videoMaxrateKbps}k`,
        "-bufsize",
        `${target.videoBufsizeKbps}k`,
        "-profile:v",
        "high",
        "-level",
        "4.2",
        "-g",
        "60",
        "-keyint_min",
        "60",
        "-sc_threshold",
        "0",
        "-x264-params",
        "open-gop=0",
        "-pix_fmt",
        "yuv420p",
        "-color_range",
        "tv",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-r",
        "30",
        "-c:a",
        "aac",
        "-b:a",
        `${target.audioBitrateKbps}k`,
        "-ar",
        "48000",
        "-ac",
        "2",
        "-shortest",
        "-movflags",
        "+faststart",
        "-use_editlist",
        "0",
        tmpOut,
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );
    const outStat = fs.statSync(/*turbopackIgnore: true*/ tmpOut);
    return {
      uploadPath: tmpOut,
      uploadSizeBytes: outStat.size,
      cleanupPath: tmpOut,
      resolutionLabel: target.resolutionLabel,
    };
  } catch {
    fs.rmSync(/*turbopackIgnore: true*/ tmpOut, { force: true });
    return {
      uploadPath: inputPath,
      uploadSizeBytes: originalSizeBytes,
      cleanupPath: null,
      resolutionLabel: "original",
    };
  }
}

export function buildInstagramContainerParams(opts: {
  caption: string;
  attributionText?: string | null;
  shareToFeed?: boolean;
  thumbOffsetMs?: number;
  coverUrl?: string | null;
  videoUrl?: string | null;
}): Record<string, string> {
  const fullCaption = combineCaptionWithAttribution(opts.caption, opts.attributionText, 2200);
  const params: Record<string, string> = {
    media_type: "REELS",
    caption: fullCaption,
    share_to_feed: opts.shareToFeed === false ? "false" : "true",
  };

  if (opts.videoUrl && opts.videoUrl.trim()) {
    params.video_url = opts.videoUrl.trim();
  } else {
    params.upload_type = "resumable";
  }

  if (opts.coverUrl && opts.coverUrl.trim()) {
    params.cover_url = opts.coverUrl.trim();
  } else if (
    typeof opts.thumbOffsetMs === "number" &&
    Number.isFinite(opts.thumbOffsetMs) &&
    opts.thumbOffsetMs >= 0
  ) {
    params.thumb_offset = String(Math.round(opts.thumbOffsetMs));
  }

  return params;
}

export async function pollInstagramContainerUntilReady(opts: {
  containerId: string;
  accessToken: string;
  graphVersion: string;
  pollIntervalMs?: number;
  maxPolls?: number;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const pollIntervalMs = opts.pollIntervalMs ?? 5000;
  const maxPolls = opts.maxPolls ?? 120;

  for (let i = 0; i < maxPolls; i++) {
    const url = new URL(
      `https://graph.facebook.com/${opts.graphVersion}/${opts.containerId}`
    );
    url.searchParams.set("fields", "status_code,status");
    url.searchParams.set("access_token", opts.accessToken);

    const res = await fetchWithTimeout(
      url.toString(),
      undefined,
      DEFAULT_API_TIMEOUT_MS,
      fetchImpl
    );
    const data = (await res.json().catch(() => ({}))) as MetaGraphErrorPayload & {
      status_code?: string;
      status?: string;
    };

    if (!res.ok || data.error) {
      throwMetaGraphError(res.status, data, "Instagram container status check failed");
    }

    const code = data.status_code;
    if (code === "FINISHED" || code === "PUBLISHED") {
      return;
    }
    if (code === "ERROR" || code === "EXPIRED") {
      throw new PlatformApiError({
        message: `Instagram container failed processing (${code}${data.status ? `: ${data.status}` : ""}).`,
        code: `IG_CONTAINER_${code}`,
        retryable: false,
      });
    }

    if (i < maxPolls - 1) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }

  throw new PlatformApiError({
    message: "Timed out waiting for Instagram Reels container to finish processing.",
    code: "IG_CONTAINER_TIMEOUT",
    retryable: true,
  });
}

type SavedInstagramContainer = {
  containerId: string;
  uploadUrl: string;
};

function parseSavedContainer(raw: string | null | undefined): SavedInstagramContainer | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedInstagramContainer>;
    if (parsed.containerId && parsed.uploadUrl) {
      return { containerId: parsed.containerId, uploadUrl: parsed.uploadUrl };
    }
  } catch {
    // ignore malformed container data
  }
  return null;
}

async function prepareInstagramTunnelHdFile(
  inputPath: string,
  originalSizeBytes: number,
  videoId: string,
  durationMs?: number | null
): Promise<{
  uploadPath: string;
  uploadSizeBytes: number;
  cleanupPath: string | null;
  usedHdDerivative: boolean;
}> {
  const probe = await probeMp4ForInstagram(inputPath, originalSizeBytes);
  const effectiveDurationMs =
    durationMs ?? (probe.videoDurationSec ? probe.videoDurationSec * 1000 : null);
  if (!needsInstagramTunnelHdNormalization(probe) && originalSizeBytes <= TARGET_IG_TUNNEL_HD_BYTES * 1.15) {
    return {
      uploadPath: inputPath,
      uploadSizeBytes: originalSizeBytes,
      cleanupPath: null,
      usedHdDerivative: false,
    };
  }

  const derivativesDir = path.join(/*turbopackIgnore: true*/ getMediaRoot(), "derivatives");
  fs.mkdirSync(/*turbopackIgnore: true*/ derivativesDir, { recursive: true });
  const outPath = path.join(/*turbopackIgnore: true*/ derivativesDir, `ig-hd-${videoId}.mp4`);

  try {
    await execFileAsync(
      "ffmpeg",
      buildInstagramTunnelHdFfmpegArgs(inputPath, outPath, effectiveDurationMs),
      {
        maxBuffer: 10 * 1024 * 1024,
      }
    );
    const outStat = fs.statSync(/*turbopackIgnore: true*/ outPath);
    return {
      uploadPath: outPath,
      uploadSizeBytes: outStat.size,
      cleanupPath: outPath,
      usedHdDerivative: true,
    };
  } catch {
    fs.rmSync(/*turbopackIgnore: true*/ outPath, { force: true });
    return {
      uploadPath: inputPath,
      uploadSizeBytes: originalSizeBytes,
      cleanupPath: null,
      usedHdDerivative: false,
    };
  }
}

export function isPublicPullFailureError(err: unknown): boolean {
  if (!(err instanceof PlatformApiError)) return false;
  if (err.code === "IG_CONTAINER_ERROR" || err.code === "IG_CONTAINER_EXPIRED") {
    return true;
  }
  return /2207077|2207052|Media upload has failed/i.test(err.message);
}

export function isRuploadSizeTimeoutError(err: unknown): boolean {
  if (err instanceof PlatformApiError) {
    if (err.code === "META_RUPLOAD_PROCESSINGFAILEDERROR") return true;
    return /ProcessingFailedError|Request processing failed/i.test(err.message);
  }
  if (err instanceof Error) {
    return /socket timed out|ProcessingFailedError/i.test(err.message);
  }
  return false;
}

async function resolveOptionalInstagramPublicMediaUrls(
  videoId: string,
  hasThumbnail9x16: boolean,
  preferHdDerivative = false,
  skipHealthCheck = false
): Promise<{ videoUrl: string | null; coverUrl: string | null }> {
  const rows = await prisma.appSetting
    .findMany({
      where: {
        key: {
          in: ["publicMediaBaseUrl", "enableInstagramTunnel", "worker.activeTunnelUrl"],
        },
      },
    })
    .catch(() => []);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const manualBase = map.get("publicMediaBaseUrl")?.trim() ?? "";
  const tunnelEnabled =
    map.get("enableInstagramTunnel") === "true" || getEnv().ENABLE_SIGNED_MEDIA_SERVER;
  const activeTunnel = tunnelEnabled ? (map.get("worker.activeTunnelUrl")?.trim() ?? "") : "";
  const baseUrl = manualBase || activeTunnel;
  if (!baseUrl) return { videoUrl: null, coverUrl: null };
  const cleanBase = baseUrl.replace(/\/+$/, "");

  if (!skipHealthCheck) {
    const reachable = await probePublicTunnelHealth(cleanBase, { timeoutMs: 6000 });
    if (!reachable) {
      console.warn(
        `[instagram] Public media tunnel unreachable (${cleanBase}); falling back to direct rupload.`
      );
      return { videoUrl: null, coverUrl: null };
    }
  }

  try {
    const videoKind = preferHdDerivative ? "ig-hd" : "";
    const videoSig = signMediaAsset(videoId, undefined, videoKind);
    const videoKindParam = preferHdDerivative ? "kind=ig-hd&" : "";
    let coverUrl: string | null = null;
    if (hasThumbnail9x16) {
      const coverSig = signMediaAsset(videoId, undefined, "cover");
      coverUrl = `${cleanBase}/media/${videoId}?kind=cover&expires=${coverSig.expires}&signature=${encodeURIComponent(coverSig.signature)}`;
    }
    return {
      videoUrl: `${cleanBase}/media/${videoId}?${videoKindParam}expires=${videoSig.expires}&signature=${encodeURIComponent(videoSig.signature)}`,
      coverUrl,
    };
  } catch {
    return { videoUrl: null, coverUrl: null };
  }
}

export const instagramAdapter: PlatformAdapter = {
  platform: "INSTAGRAM",

  validate(input: PublishInput) {
    return validateForPlatform({
      platform: "INSTAGRAM",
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
        message:
          "Instagram job has no connected Professional account. Connect Meta in Accounts first.",
        code: "NO_CONNECTED_ACCOUNT",
        retryable: false,
      });
    }

    const { accessToken, platformAccountId: igUserId } = await getValidMetaAccountToken(
      input.accountId,
      "INSTAGRAM"
    );
    const stat = fs.statSync(/*turbopackIgnore: true*/ input.filePath);
    const graphVersion = getEnv().META_GRAPH_API_VERSION;

    let effectiveFileSize = stat.size;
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
        totalBytes: effectiveFileSize,
        bytesPerSec,
        percent: Math.max(0, Math.min(100, Math.round(percent))),
        updatedAt: new Date().toISOString(),
      });
    };

    await emitProgress("INITIALIZING", 0, 0, 2);

    const jobRow = await prisma.publishJob.findUnique({
      where: { id: input.jobId },
      select: { videoId: true, remoteContainerId: true },
    });

    let container = parseSavedContainer(jobRow?.remoteContainerId);
    let skipUpload = false;
    let skipPolling = false;

    if (container) {
      const probe = await probeMetaRuploadProgress({
        nodeId: container.containerId,
        accessToken,
        graphVersion,
      });
      if (probe.statusCode === "FINISHED" || probe.statusCode === "PUBLISHED") {
        // Already uploaded & encoded — skip straight to media_publish without creating a new container
        skipUpload = true;
        skipPolling = true;
      } else {
        // Instagram rupload containers do not expose exact byte offset on GET status, so reusing an
        // interrupted container with offset=0 triggers HTTP 400 OffsetInvalidError. Create a fresh container.
        container = null;
      }
    }

    const initialPublicUrls = jobRow?.videoId
      ? await resolveOptionalInstagramPublicMediaUrls(
          jobRow.videoId,
          Boolean(input.thumbnail9x16Path),
          false
        )
      : { videoUrl: null, coverUrl: null };
    const usePublicPull = Boolean(initialPublicUrls.videoUrl);

    const measuredBytesPerSec = await readMeasuredUploadBytesPerSec();

    // Prepare Instagram-compliant MP4:
    // - Tunnel mode: 1080x1920 Full HD sweet spot (yuv420p, bt709, CRF 21, maxrate 4.5M, closed GOP, AAC 128k 48kHz, +faststart)
    // - Direct rupload fallback: adaptive budget based on measured upload speed (up to 32 MB 1080p HD on fast fiber, down to 3.8 MB on slow links)
    const prepared = skipUpload
      ? {
          uploadPath: input.filePath,
          uploadSizeBytes: stat.size,
          cleanupPath: null,
          usedHdDerivative: false,
          resolutionLabel: "existing",
        }
      : usePublicPull && jobRow?.videoId
        ? {
            ...(await prepareInstagramTunnelHdFile(
              input.filePath,
              stat.size,
              jobRow.videoId,
              input.durationMs
            )),
            resolutionLabel: "1080p HD",
          }
        : {
            ...(await prepareInstagramUploadFile(
              input.filePath,
              stat.size,
              input.durationMs,
              measuredBytesPerSec
            )),
            usedHdDerivative: false,
          };

    let deliverySummary = usePublicPull
      ? `tunnel ${prepared.resolutionLabel}`
      : `rupload ${prepared.resolutionLabel}`;

    const publicUrls =
      usePublicPull && jobRow?.videoId && prepared.usedHdDerivative
        ? await resolveOptionalInstagramPublicMediaUrls(
            jobRow.videoId,
            Boolean(input.thumbnail9x16Path),
            true,
            true
          )
        : initialPublicUrls;
    effectiveFileSize = prepared.uploadSizeBytes;
    const cleanupPaths: string[] = [];
    if (prepared.cleanupPath) {
      cleanupPaths.push(prepared.cleanupPath);
    }

    const createInstagramContainer = async (opts: {
      videoUrl?: string | null;
      coverUrl?: string | null;
    }): Promise<SavedInstagramContainer> => {
      const params = buildInstagramContainerParams({
        caption: input.caption,
        attributionText: input.attributionText,
        shareToFeed: input.platformOptions.shareToFeed !== false,
        thumbOffsetMs:
          typeof input.platformOptions.thumbOffsetMs === "number"
            ? input.platformOptions.thumbOffsetMs
            : 1000,
        coverUrl: opts.coverUrl,
        videoUrl: opts.videoUrl,
      });

      const body = new URLSearchParams({
        ...params,
        access_token: accessToken,
      });

      const createRes = await fetchWithTimeout(
        `https://graph.facebook.com/${graphVersion}/${igUserId}/media`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        }
      );
      const createData = (await createRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
        id?: string;
        uri?: string;
      };

      if (!createRes.ok || !createData.id) {
        const classified = classifyMetaGraphError(createRes.status, createData);
        if (classified.isAuthExpired && input.accountId) {
          await markMetaAccountReauthRequired(input.accountId);
        }
        throwMetaGraphError(createRes.status, createData, "Instagram container creation failed");
      }

      const nextContainer: SavedInstagramContainer = {
        containerId: createData.id,
        uploadUrl:
          createData.uri ||
          `https://rupload.facebook.com/ig-api-upload/${graphVersion}/${createData.id}`,
      };

      await prisma.publishJob
        .update({
          where: { id: input.jobId },
          data: { remoteContainerId: JSON.stringify(nextContainer) },
        })
        .catch(() => null);

      return nextContainer;
    };

    const uploadViaDirectRuploadWithStepDown = async (opts: {
      initialContainer: SavedInstagramContainer;
      initialPath: string;
      initialSizeBytes: number;
      progressBasePct: number;
      progressSpanPct: number;
      modePrefix: string;
      initialResolutionLabel: string;
    }): Promise<SavedInstagramContainer> => {
      let activeContainer = opts.initialContainer;
      try {
        await uploadFileToMetaRupload({
          uploadUrl: activeContainer.uploadUrl,
          filePath: opts.initialPath,
          totalBytes: opts.initialSizeBytes,
          startOffset: 0,
          accessToken,
          onProgress: (bytesUploaded, bytesPerSec) => {
            const pct =
              opts.initialSizeBytes > 0
                ? opts.progressBasePct + (bytesUploaded / opts.initialSizeBytes) * opts.progressSpanPct
                : 85;
            return emitProgress("UPLOADING_VIDEO", bytesUploaded, bytesPerSec, pct);
          },
        });
        deliverySummary = `${opts.modePrefix} ${opts.initialResolutionLabel}`;
        return activeContainer;
      } catch (uploadErr) {
        if (!isRuploadSizeTimeoutError(uploadErr) || opts.initialSizeBytes <= MAX_IG_RUPLOAD_DIRECT_BYTES) {
          throw uploadErr;
        }
        console.warn(
          `[instagram] Direct rupload (${(opts.initialSizeBytes / (1024 * 1024)).toFixed(1)} MB) timed out with ProcessingFailedError; stepping down to compact <=4.2 MB profile.`
        );
        const compactPrepared = await prepareInstagramUploadFile(
          input.filePath,
          stat.size,
          input.durationMs,
          null
        );
        if (compactPrepared.cleanupPath) {
          cleanupPaths.push(compactPrepared.cleanupPath);
        }
        effectiveFileSize = compactPrepared.uploadSizeBytes;
        activeContainer = await createInstagramContainer({
          videoUrl: null,
          coverUrl: null,
        });
        await uploadFileToMetaRupload({
          uploadUrl: activeContainer.uploadUrl,
          filePath: compactPrepared.uploadPath,
          totalBytes: effectiveFileSize,
          startOffset: 0,
          accessToken,
          onProgress: (bytesUploaded, bytesPerSec) => {
            const pct =
              effectiveFileSize > 0
                ? opts.progressBasePct + (bytesUploaded / effectiveFileSize) * opts.progressSpanPct
                : 85;
            return emitProgress("UPLOADING_VIDEO", bytesUploaded, bytesPerSec, pct);
          },
        });
        deliverySummary = `${opts.modePrefix} compact ${compactPrepared.resolutionLabel}`;
        return activeContainer;
      }
    };

    try {
      // Step 1: Create Reels container (async video_url pull if tunnel is healthy, else direct rupload)
      if (!container) {
        container = await createInstagramContainer({
          videoUrl: publicUrls.videoUrl,
          coverUrl: publicUrls.coverUrl,
        });
      }

      // Step 2: Upload binary to rupload.facebook.com (skipped when Meta pulls via video_url)
      if (!skipUpload && !usePublicPull) {
        container = await uploadViaDirectRuploadWithStepDown({
          initialContainer: container,
          initialPath: prepared.uploadPath,
          initialSizeBytes: effectiveFileSize,
          progressBasePct: 5,
          progressSpanPct: 80,
          modePrefix: "rupload",
          initialResolutionLabel: prepared.resolutionLabel,
        });
      }

      // Step 3: Poll until container status_code === FINISHED
      // If public tunnel pull fails (e.g. error 2207077 from transient tunnel drop or cover_url),
      // retry tunnel once without cover_url if still healthy; only then fall back to direct rupload.
      await emitProgress("FINALIZING", effectiveFileSize, 0, 90);
      if (!skipPolling) {
        try {
          await pollInstagramContainerUntilReady({
            containerId: container.containerId,
            accessToken,
            graphVersion,
          });
        } catch (pollErr) {
          if (usePublicPull && !skipUpload && isPublicPullFailureError(pollErr)) {
            let tunnelRetrySucceeded = false;
            if (publicUrls.videoUrl) {
              const retryUrls = jobRow?.videoId
                ? await resolveOptionalInstagramPublicMediaUrls(
                    jobRow.videoId,
                    false,
                    prepared.usedHdDerivative,
                    false
                  )
                : { videoUrl: null, coverUrl: null };
              if (retryUrls.videoUrl) {
                console.warn(
                  `[instagram] Public video_url pull failed (${pollErr instanceof Error ? pollErr.message : String(pollErr)}); retrying tunnel once without cover_url.`
                );
                try {
                  container = await createInstagramContainer({
                    videoUrl: retryUrls.videoUrl,
                    coverUrl: null,
                  });
                  await pollInstagramContainerUntilReady({
                    containerId: container.containerId,
                    accessToken,
                    graphVersion,
                  });
                  tunnelRetrySucceeded = true;
                  deliverySummary = `tunnel ${prepared.resolutionLabel} (retry)`;
                } catch (retryErr) {
                  if (!isPublicPullFailureError(retryErr)) {
                    throw retryErr;
                  }
                }
              }
            }

            if (!tunnelRetrySucceeded) {
              console.warn(
                `[instagram] Public video_url pull failed (${pollErr instanceof Error ? pollErr.message : String(pollErr)}); falling back to adaptive direct rupload.`
              );
              const fallbackPrepared = await prepareInstagramUploadFile(
                input.filePath,
                stat.size,
                input.durationMs,
                measuredBytesPerSec
              );
              if (fallbackPrepared.cleanupPath) {
                cleanupPaths.push(fallbackPrepared.cleanupPath);
              }
              effectiveFileSize = fallbackPrepared.uploadSizeBytes;
              container = await createInstagramContainer({
                videoUrl: null,
                coverUrl: null,
              });
              container = await uploadViaDirectRuploadWithStepDown({
                initialContainer: container,
                initialPath: fallbackPrepared.uploadPath,
                initialSizeBytes: effectiveFileSize,
                progressBasePct: 10,
                progressSpanPct: 75,
                modePrefix: "rupload fallback",
                initialResolutionLabel: fallbackPrepared.resolutionLabel,
              });
              await emitProgress("FINALIZING", effectiveFileSize, 0, 90);
              await pollInstagramContainerUntilReady({
                containerId: container.containerId,
                accessToken,
                graphVersion,
              });
            }
          } else {
            throw pollErr;
          }
        }
      }

      // Step 4: Publish the finished Reels container
      await emitProgress("FINALIZING", effectiveFileSize, 0, 96);
      const publishBody = new URLSearchParams({
        creation_id: container.containerId,
        access_token: accessToken,
      });
      const publishRes = await fetchWithTimeout(
        `https://graph.facebook.com/${graphVersion}/${igUserId}/media_publish`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: publishBody.toString(),
        }
      );
      const publishData = (await publishRes.json().catch(() => ({}))) as MetaGraphErrorPayload & {
        id?: string;
      };
      if (!publishRes.ok || !publishData.id) {
        const classified = classifyMetaGraphError(publishRes.status, publishData);
        if (classified.isAuthExpired && input.accountId) {
          await markMetaAccountReauthRequired(input.accountId);
        }
        throwMetaGraphError(publishRes.status, publishData, "Instagram media_publish failed");
      }

      // Best-effort permalink lookup
      let remoteUrl: string | undefined;
      try {
        const linkUrl = new URL(
          `https://graph.facebook.com/${graphVersion}/${publishData.id}`
        );
        linkUrl.searchParams.set("fields", "permalink");
        linkUrl.searchParams.set("access_token", accessToken);
        const linkRes = await fetchWithTimeout(linkUrl.toString());
        if (linkRes.ok) {
          const linkData = (await linkRes.json().catch(() => ({}))) as { permalink?: string };
          if (linkData.permalink) remoteUrl = linkData.permalink;
        }
      } catch {
        // Non-fatal; publish succeeded
      }

      await emitProgress("FINALIZING", effectiveFileSize, 0, 100);

      const sizeMb = (effectiveFileSize / (1024 * 1024)).toFixed(1);
      return {
        status: "PUBLISHED",
        remoteId: publishData.id,
        remoteContainerId: JSON.stringify(container),
        remoteUrl,
        message: `Published Instagram Reel (${publishData.id}) [${deliverySummary}, ${sizeMb} MB].`,
      };
    } finally {
      for (const cleanupPath of cleanupPaths) {
        fs.rmSync(/*turbopackIgnore: true*/ cleanupPath, { force: true });
      }
    }
  },
};
