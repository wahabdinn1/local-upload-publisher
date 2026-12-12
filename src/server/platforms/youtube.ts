import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DEFAULT_API_TIMEOUT_MS, fetchWithTimeout, UPLOAD_CHUNK_TIMEOUT_MS } from "@/lib/http";
import { getValidGoogleAccessToken, YOUTUBE_CAPTION_SCOPE } from "@/lib/oauth/google";
import { prisma } from "@/lib/prisma";
import { sanitizeYouTubeTags } from "@/lib/youtube-tags";

export { sanitizeYouTubeTags };
import { classifyHttpErrorRetryable, PlatformApiError } from "../publishing/retry";
import { isLongFormDuration, validateForPlatform } from "../publishing/validation";
import type { PlatformAdapter, PublishInput, PublishResult } from "./types";

const execFileAsync = promisify(execFile);

const YT_UPLOAD_URL =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";
const YT_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
const YT_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";
const YT_PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems";
const YT_THUMBNAILS_URL =
  "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";
const YT_CAPTIONS_URL =
  "https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart";

const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const NATIVE_SCHEDULE_LEAD_MS = 2 * 60 * 1000;
export const YOUTUBE_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB (multiple of 256 KiB for smooth live speed updates)

export type YouTubeUploadMetadata = {
  snippet: {
    title: string;
    description: string;
    tags?: string[];
    categoryId: string;
    defaultLanguage?: string;
  };
  status: {
    privacyStatus: "private" | "public" | "unlisted";
    publishAt?: string;
    selfDeclaredMadeForKids: boolean;
  };
  isFutureSchedule: boolean;
};

export function mergeCaptionWithAttribution(
  caption: string,
  attributionText?: string | null,
  maxChars = 5000
): string {
  let description = caption.trim();
  const attr = attributionText?.trim();
  if (attr && !description.toLowerCase().includes(attr.toLowerCase())) {
    description = description ? `${description}\n\n${attr}` : attr;
  }
  return description.slice(0, maxChars);
}

export function buildYouTubeUploadMetadata(
  input: Pick<
    PublishInput,
    "title" | "caption" | "attributionText" | "scheduledAt" | "privacy" | "platformOptions"
  >,
  nowMs = Date.now()
): YouTubeUploadMetadata {
  const rawTitle = (input.title || "Short Video").trim();
  const title = rawTitle.slice(0, 100);
  const description = mergeCaptionWithAttribution(input.caption, input.attributionText, 5000);

  const tags = sanitizeYouTubeTags(input.platformOptions.tags);
  const categoryId =
    typeof input.platformOptions.categoryId === "string" &&
    input.platformOptions.categoryId.trim()
      ? input.platformOptions.categoryId.trim()
      : "27";
  const defaultLanguage =
    typeof input.platformOptions.defaultLanguage === "string" &&
    input.platformOptions.defaultLanguage.trim()
      ? input.platformOptions.defaultLanguage.trim()
      : undefined;
  const selfDeclaredMadeForKids = Boolean(input.platformOptions.selfDeclaredMadeForKids);

  const isFutureSchedule = input.scheduledAt.getTime() > nowMs + NATIVE_SCHEDULE_LEAD_MS;
  const desiredPrivacy = (input.privacy ?? "PUBLIC").toLowerCase() as
    | "public"
    | "unlisted"
    | "private";

  return {
    snippet: {
      title,
      description,
      ...(tags.length > 0 ? { tags } : {}),
      categoryId,
      ...(defaultLanguage ? { defaultLanguage } : {}),
    },
    status: isFutureSchedule
      ? {
          privacyStatus: "private",
          publishAt: input.scheduledAt.toISOString(),
          selfDeclaredMadeForKids,
        }
      : {
          privacyStatus: desiredPrivacy,
          selfDeclaredMadeForKids,
        },
    isFutureSchedule,
  };
}

export function parseGoogleRangeHeader(rangeHeader: string | null): number {
  if (!rangeHeader) return 0;
  const match = /^bytes=0-(\d+)$/i.exec(rangeHeader.trim());
  if (!match) return 0;
  const lastByte = Number(match[1]);
  return Number.isFinite(lastByte) && lastByte >= 0 ? lastByte + 1 : 0;
}

export type ResumableProbeResult =
  | { kind: "resume"; nextOffset: number }
  | { kind: "completed"; videoId: string }
  | { kind: "expired" };

export async function probeResumableUploadOffset(
  uploadUrl: string,
  totalBytes: number,
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<ResumableProbeResult> {
  const res = await fetchWithTimeout(
    uploadUrl,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Length": "0",
        "Content-Range": `bytes */${totalBytes}`,
      },
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );

  if (res.status === 308) {
    return {
      kind: "resume",
      nextOffset: parseGoogleRangeHeader(res.headers.get("range")),
    };
  }

  if (res.status === 200 || res.status === 201) {
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    if (data.id) {
      return { kind: "completed", videoId: data.id };
    }
    return { kind: "expired" };
  }

  if (res.status === 404 || res.status === 410) {
    return { kind: "expired" };
  }

  throw await parseGoogleApiError(res, "YouTube resumable session probe failed");
}

export async function uploadFileResumableChunks(opts: {
  filePath: string;
  totalBytes: number;
  uploadUrl: string;
  accessToken: string;
  chunkSizeBytes?: number;
  startOffset?: number;
  fetchImpl?: typeof fetch;
  onChunkUploaded?: (info: {
    bytesUploaded: number;
    totalBytes: number;
    bytesPerSec: number;
  }) => void;
}): Promise<string> {
  const chunkSize = opts.chunkSizeBytes ?? YOUTUBE_CHUNK_SIZE_BYTES;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const totalBytes = opts.totalBytes;
  let offset = Math.max(0, Math.min(opts.startOffset ?? 0, totalBytes));
  const sessionStartMs = Date.now();
  const sessionStartOffset = offset;

  const fd = fs.openSync(/*turbopackIgnore: true*/ opts.filePath, "r");
  try {
    while (offset < totalBytes) {
      const length = Math.min(chunkSize, totalBytes - offset);
      const buffer = Buffer.allocUnsafe(length);
      const bytesRead = fs.readSync(fd, buffer, 0, length, offset);
      if (bytesRead <= 0) {
        throw new PlatformApiError({
          message: "Unexpected EOF while reading local video chunk.",
          code: "UNEXPECTED_EOF",
          retryable: false,
        });
      }
      const slice = bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
      const end = offset + slice.length - 1;

      const res = await fetchWithTimeout(
        opts.uploadUrl,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${opts.accessToken}`,
            "Content-Type": "video/mp4",
            "Content-Length": String(slice.length),
            "Content-Range": `bytes ${offset}-${end}/${totalBytes}`,
          },
          body: new Uint8Array(slice),
        },
        UPLOAD_CHUNK_TIMEOUT_MS,
        fetchImpl
      );

      if (res.status === 308) {
        const acknowledgedOffset = parseGoogleRangeHeader(res.headers.get("range"));
        offset = acknowledgedOffset > offset ? acknowledgedOffset : end + 1;
        const elapsedSec = Math.max(0.2, (Date.now() - sessionStartMs) / 1000);
        const transferredThisRun = Math.max(0, offset - sessionStartOffset);
        const bytesPerSec = Math.round(transferredThisRun / elapsedSec);
        opts.onChunkUploaded?.({ bytesUploaded: offset, totalBytes, bytesPerSec });
        continue;
      }

      if (res.status === 200 || res.status === 201) {
        const uploaded = (await res.json().catch(() => ({}))) as { id?: string };
        if (!uploaded.id) {
          throw new PlatformApiError({
            message: "YouTube upload finished without returning a video ID.",
            code: "MISSING_VIDEO_ID",
            retryable: false,
          });
        }
        const elapsedSec = Math.max(0.2, (Date.now() - sessionStartMs) / 1000);
        const transferredThisRun = Math.max(0, totalBytes - sessionStartOffset);
        opts.onChunkUploaded?.({
          bytesUploaded: totalBytes,
          totalBytes,
          bytesPerSec: Math.round(transferredThisRun / elapsedSec),
        });
        return uploaded.id;
      }

      if (res.status === 404 || res.status === 410) {
        throw new PlatformApiError({
          message: "YouTube resumable upload session expired; restarting upload.",
          code: "UPLOAD_SESSION_EXPIRED",
          httpStatus: res.status,
          retryable: true,
        });
      }

      throw await parseGoogleApiError(res, "YouTube video chunk upload failed");
    }

    throw new PlatformApiError({
      message: "Upload loop ended without a YouTube video ID.",
      code: "MISSING_VIDEO_ID",
      retryable: true,
    });
  } finally {
    fs.closeSync(fd);
  }
}

async function parseGoogleApiError(res: Response, fallbackPrefix: string): Promise<PlatformApiError> {
  const retryAfterRaw = res.headers.get("retry-after");
  const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : undefined;
  const body = (await res.json().catch(() => null)) as {
    error?: {
      message?: string;
      errors?: Array<{ reason?: string; message?: string }>;
    };
  } | null;
  const reason = body?.error?.errors?.[0]?.reason;
  const message =
    body?.error?.message ||
    body?.error?.errors?.[0]?.message ||
    `${fallbackPrefix} (HTTP ${res.status})`;

  return new PlatformApiError({
    message: `${fallbackPrefix}: ${message}`,
    code: reason || `HTTP_${res.status}`,
    httpStatus: res.status,
    retryable: classifyHttpErrorRetryable(res.status, reason),
    retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
  });
}

async function prepareThumbnailBuffer(
  thumbPath: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const ext = path.extname(thumbPath).toLowerCase();
  const raw = fs.readFileSync(/*turbopackIgnore: true*/ thumbPath);
  if (raw.length <= MAX_THUMBNAIL_BYTES && (ext === ".jpg" || ext === ".jpeg" || ext === ".png")) {
    return {
      buffer: raw,
      mimeType: ext === ".png" ? "image/png" : "image/jpeg",
    };
  }

  // Convert/compress to JPEG under YouTube's 2 MB thumbnails.set cap using local ffmpeg.
  const tmpOut = path.join(/*turbopackIgnore: true*/ os.tmpdir(), `hubz-yt-thumb-${Date.now()}.jpg`);
  try {
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      thumbPath,
      "-q:v",
      "3",
      "-vf",
      "scale='min(1280,iw)':-2",
      tmpOut,
    ]);
    return { buffer: fs.readFileSync(/*turbopackIgnore: true*/ tmpOut), mimeType: "image/jpeg" };
  } finally {
    fs.rmSync(/*turbopackIgnore: true*/ tmpOut, { force: true });
  }
}

async function uploadOptionalThumbnail(
  videoId: string,
  thumbPath: string,
  accessToken: string
): Promise<string | null> {
  if (!fs.existsSync(thumbPath)) return null;
  const { buffer, mimeType } = await prepareThumbnailBuffer(thumbPath);
  const url = `${YT_THUMBNAILS_URL}?videoId=${encodeURIComponent(videoId)}&uploadType=media`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": mimeType,
      "Content-Length": String(buffer.length),
    },
    body: new Uint8Array(buffer),
  });
  if (!res.ok) {
    const err = await parseGoogleApiError(res, "Thumbnail skipped");
    return err.message;
  }
  return "Thumbnail uploaded";
}

async function uploadOptionalCaption(
  videoId: string,
  srtPath: string,
  language: string,
  accessToken: string
): Promise<string | null> {
  if (!fs.existsSync(srtPath)) return null;
  const srtContent = fs.readFileSync(/*turbopackIgnore: true*/ srtPath, "utf8");
  const boundary = `hubz_srt_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    snippet: {
      videoId,
      language: language || "id",
      name: language === "en" ? "English" : "Indonesian",
      isDraft: false,
    },
  });

  const payload = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/x-subrip; charset=UTF-8",
    "",
    srtContent,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const res = await fetchWithTimeout(YT_CAPTIONS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: payload,
  });

  if (!res.ok) {
    const err = await parseGoogleApiError(res, "Captions skipped");
    return err.message;
  }
  return "SRT captions uploaded";
}

export function buildYouTubeRemoteUrl(
  videoId: string,
  meta?: { durationMs?: number | null; width?: number | null; height?: number | null }
): string {
  const isLandscape =
    meta?.width != null && meta?.height != null && meta.width > meta.height;
  if (isLongFormDuration(meta?.durationMs) || isLandscape) {
    return `https://www.youtube.com/watch?v=${videoId}`;
  }
  return `https://youtube.com/shorts/${videoId}`;
}

export function extractYouTubePlaylistId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      const list = new URL(trimmed).searchParams.get("list")?.trim();
      return list && /^[a-zA-Z0-9_-]{10,100}$/.test(list) ? list : null;
    }
  } catch {
    return null;
  }
  return /^[a-zA-Z0-9_-]{10,100}$/.test(trimmed) ? trimmed : null;
}

export async function addVideoToYouTubePlaylist(opts: {
  videoId: string;
  playlistId: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const res = await fetchWithTimeout(
    `${YT_PLAYLIST_ITEMS_URL}?part=snippet`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        snippet: {
          playlistId: opts.playlistId,
          resourceId: {
            kind: "youtube#video",
            videoId: opts.videoId,
          },
        },
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    opts.fetchImpl ?? fetch
  );
  if (!res.ok) {
    const err = await parseGoogleApiError(res, "Playlist skipped");
    return err.message;
  }
  return `Added to playlist ${opts.playlistId}`;
}

export function classifyYouTubeVideoRemoteStatus(status?: {
  privacyStatus?: string;
  publishAt?: string;
}): "PUBLISHED" | "PLATFORM_SCHEDULED" {
  const privacy = status?.privacyStatus?.toLowerCase();
  if (privacy === "public" || (privacy === "unlisted" && !status?.publishAt)) {
    return "PUBLISHED";
  }
  return "PLATFORM_SCHEDULED";
}

export async function findRecentUploadedYouTubeVideo(opts: {
  accessToken: string;
  expectedTitle: string;
  createdAfter: Date;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const normalizedExpected = opts.expectedTitle.trim().toLowerCase();
  if (!normalizedExpected) return null;

  const chRes = await fetchWithTimeout(
    `${YT_CHANNELS_URL}?part=contentDetails&mine=true`,
    { headers: { Authorization: `Bearer ${opts.accessToken}` } },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  if (!chRes.ok) return null;
  const chData = (await chRes.json().catch(() => ({}))) as {
    items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
  };
  const uploadsPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsPlaylistId) return null;

  const listUrl = `${YT_PLAYLIST_ITEMS_URL}?part=snippet&playlistId=${encodeURIComponent(
    uploadsPlaylistId
  )}&maxResults=10`;
  const listRes = await fetchWithTimeout(
    listUrl,
    { headers: { Authorization: `Bearer ${opts.accessToken}` } },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  if (!listRes.ok) return null;
  const listData = (await listRes.json().catch(() => ({}))) as {
    items?: Array<{
      snippet?: {
        title?: string;
        publishedAt?: string;
        resourceId?: { videoId?: string };
      };
    }>;
  };

  // Allow 2-minute clock skew buffer before job creation
  const cutoffMs = opts.createdAfter.getTime() - 2 * 60 * 1000;
  for (const item of listData.items ?? []) {
    const title = item.snippet?.title?.trim().toLowerCase();
    const videoId = item.snippet?.resourceId?.videoId;
    const publishedMs = item.snippet?.publishedAt ? Date.parse(item.snippet.publishedAt) : NaN;
    if (
      title === normalizedExpected &&
      videoId &&
      Number.isFinite(publishedMs) &&
      publishedMs >= cutoffMs
    ) {
      return videoId;
    }
  }
  return null;
}

export async function publishYouTubeVideoNow(opts: {
  videoId: string;
  accessToken: string;
  selfDeclaredMadeForKids?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchWithTimeout(
    `${YT_VIDEOS_URL}?part=status`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        id: opts.videoId,
        status: {
          privacyStatus: "public",
          selfDeclaredMadeForKids: Boolean(opts.selfDeclaredMadeForKids),
        },
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  if (!res.ok) {
    throw await parseGoogleApiError(res, "YouTube publish-now update failed");
  }
}

export async function updateYouTubeVideoMetadata(opts: {
  videoId: string;
  accessToken: string;
  title: string;
  description: string;
  attributionText?: string | null;
  tags?: string[];
  categoryId?: string;
  defaultLanguage?: string;
  thumbnailPath?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ thumbnailNote: string | null }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const cleanTitle = opts.title.trim().slice(0, 100);
  if (!cleanTitle) {
    throw new PlatformApiError({
      message: "YouTube title cannot be empty.",
      code: "YT_TITLE_REQUIRED",
      retryable: false,
    });
  }
  const cleanDescription = mergeCaptionWithAttribution(
    opts.description,
    opts.attributionText,
    5000
  );

  let resolvedCategoryId = opts.categoryId?.trim() || "";
  let resolvedLanguage = opts.defaultLanguage?.trim() || "";
  let resolvedTags = opts.tags !== undefined ? sanitizeYouTubeTags(opts.tags) : undefined;

  if (!resolvedCategoryId || resolvedTags === undefined || !resolvedLanguage) {
    const infoRes = await fetchWithTimeout(
      `${YT_VIDEOS_URL}?part=snippet&id=${encodeURIComponent(opts.videoId)}`,
      { headers: { Authorization: `Bearer ${opts.accessToken}` } },
      DEFAULT_API_TIMEOUT_MS,
      fetchImpl
    );
    if (infoRes.ok) {
      const info = (await infoRes.json().catch(() => ({}))) as {
        items?: Array<{
          snippet?: { categoryId?: string; defaultLanguage?: string; tags?: string[] };
        }>;
      };
      const existing = info.items?.[0]?.snippet;
      if (!resolvedCategoryId && existing?.categoryId?.trim()) {
        resolvedCategoryId = existing.categoryId.trim();
      }
      if (!resolvedLanguage && existing?.defaultLanguage?.trim()) {
        resolvedLanguage = existing.defaultLanguage.trim();
      }
      if (resolvedTags === undefined && Array.isArray(existing?.tags)) {
        resolvedTags = sanitizeYouTubeTags(existing.tags);
      }
    }
  }
  if (!resolvedCategoryId) {
    resolvedCategoryId = "27";
  }

  const res = await fetchWithTimeout(
    `${YT_VIDEOS_URL}?part=snippet`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        id: opts.videoId,
        snippet: {
          title: cleanTitle,
          description: cleanDescription,
          categoryId: resolvedCategoryId,
          ...(resolvedTags && resolvedTags.length > 0 ? { tags: resolvedTags } : {}),
          ...(resolvedLanguage ? { defaultLanguage: resolvedLanguage } : {}),
        },
      }),
    },
    DEFAULT_API_TIMEOUT_MS,
    fetchImpl
  );
  if (!res.ok) {
    throw await parseGoogleApiError(res, "YouTube metadata update failed");
  }

  let thumbnailNote: string | null = null;
  if (opts.thumbnailPath) {
    thumbnailNote = await uploadOptionalThumbnail(
      opts.videoId,
      opts.thumbnailPath,
      opts.accessToken
    ).catch(
      (e: unknown) => `Thumbnail skipped: ${e instanceof Error ? e.message : "unknown error"}`
    );
  }

  return { thumbnailNote };
}

export async function syncYouTubeScheduledJobs(): Promise<{
  checked: number;
  updatedToPublished: number;
  updatedSchedule: number;
}> {
  const now = new Date();
  const scheduledJobs = await prisma.publishJob.findMany({
    where: {
      platform: "YOUTUBE",
      remotePostId: { not: null },
      OR: [
        { status: "PLATFORM_SCHEDULED" },
        // Also reconcile early-published jobs whose stored schedule timestamp is still in the future
        { status: "PUBLISHED", scheduledAtUtc: { gt: now } },
      ],
    },
    select: { id: true, status: true, accountId: true, remotePostId: true, scheduledAtUtc: true },
  });

  if (scheduledJobs.length === 0) {
    return { checked: 0, updatedToPublished: 0, updatedSchedule: 0 };
  }

  const fallbackAccount = await prisma.connectedAccount.findFirst({
    where: { platform: "YOUTUBE", status: "CONNECTED" },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });

  const byAccount = new Map<string, typeof scheduledJobs>();
  for (const job of scheduledJobs) {
    const accId = job.accountId ?? fallbackAccount?.id;
    if (!accId) continue;
    const list = byAccount.get(accId) ?? [];
    list.push(job);
    byAccount.set(accId, list);
  }

  let checked = 0;
  let updatedToPublished = 0;
  let updatedSchedule = 0;

  for (const [accountId, jobs] of byAccount.entries()) {
    try {
      const { accessToken } = await getValidGoogleAccessToken(accountId);
      for (let i = 0; i < jobs.length; i += 50) {
        const batch = jobs.slice(i, i + 50);
        const ids = batch.map((j) => j.remotePostId!).join(",");
        const url = `${YT_VIDEOS_URL}?part=snippet,status&id=${encodeURIComponent(ids)}`;
        const res = await fetchWithTimeout(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) {
          console.error(
            `[youtube] Scheduled reconcile HTTP ${res.status} for batch of ${batch.length} video(s).`
          );
          continue;
        }

        const data = (await res.json().catch(() => ({}))) as {
          items?: Array<{
            id?: string;
            snippet?: { publishedAt?: string };
            status?: { privacyStatus?: string; publishAt?: string };
          }>;
        };
        const itemByVideoId = new Map(
          (data.items ?? [])
            .filter((item) => Boolean(item.id))
            .map((item) => [item.id!, item])
        );

        for (const job of batch) {
          checked += 1;
          const remoteItem = itemByVideoId.get(job.remotePostId!);
          if (!remoteItem?.status) continue;
          // Pull back schedule edits made in YouTube Studio: when the remote
          // publishAt differs from the compose-time value we stored, the
          // remote time wins (queue must not keep showing compose data).
          if (classifyYouTubeVideoRemoteStatus(remoteItem.status) !== "PUBLISHED") {
            const remotePublishAtMs = remoteItem.status.publishAt
              ? Date.parse(remoteItem.status.publishAt)
              : NaN;
            if (
              Number.isFinite(remotePublishAtMs) &&
              Math.abs(remotePublishAtMs - job.scheduledAtUtc.getTime()) > 1000
            ) {
              await prisma.publishJob.update({
                where: { id: job.id },
                data: { scheduledAtUtc: new Date(remotePublishAtMs) },
              });
              updatedSchedule += 1;
            }
            continue;
          }
          if (classifyYouTubeVideoRemoteStatus(remoteItem.status) === "PUBLISHED") {
            const remotePublishedMs = remoteItem.snippet?.publishedAt
              ? Date.parse(remoteItem.snippet.publishedAt)
              : NaN;
            const actualPublishedAt = Number.isFinite(remotePublishedMs)
              ? new Date(remotePublishedMs)
              : now;
            const needsDateUpdate = job.scheduledAtUtc.getTime() > now.getTime();
            if (job.status !== "PUBLISHED" || needsDateUpdate) {
              await prisma.publishJob.update({
                where: { id: job.id },
                data: {
                  status: "PUBLISHED",
                  ...(needsDateUpdate ? { scheduledAtUtc: actualPublishedAt } : {}),
                },
              });
              updatedToPublished += 1;
            }
          }
        }
      }
    } catch (err) {
      console.error(`[youtube] Failed to reconcile scheduled jobs for account ${accountId}:`, err);
    }
  }

  return { checked, updatedToPublished, updatedSchedule };
}

async function checkExistingVideoStatus(
  videoId: string,
  accessToken: string
): Promise<PublishResult | null> {
  const url = `${YT_VIDEOS_URL}?part=status&id=${encodeURIComponent(videoId)}`;
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id?: string;
      status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string };
    }>;
  };
  const item = data.items?.[0];
  if (!item?.id) return null;
  return {
    status: classifyYouTubeVideoRemoteStatus(item.status),
    remoteId: item.id,
    remoteUrl: `https://youtube.com/shorts/${item.id}`,
    message: `Reconciled existing YouTube video (${item.status?.uploadStatus ?? "uploaded"}).`,
  };
}

export const youtubeAdapter: PlatformAdapter = {
  platform: "YOUTUBE",

  validate(input: PublishInput) {
    return validateForPlatform({
      platform: "YOUTUBE",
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

  async reconcile(jobId: string): Promise<PublishResult | null> {
    const job = await prisma.publishJob.findUnique({ where: { id: jobId } });
    if (!job?.remotePostId || !job.accountId) return null;
    const { accessToken } = await getValidGoogleAccessToken(job.accountId);
    return checkExistingVideoStatus(job.remotePostId, accessToken);
  },

  async publishOrSchedule(input: PublishInput): Promise<PublishResult> {
    const errors = this.validate(input).filter((i) => i.level === "error");
    if (errors.length > 0) {
      throw new PlatformApiError({
        message: errors.map((e) => e.message).join(" "),
        code: "VALIDATION_ERROR",
        retryable: false,
      });
    }

    let accountId = input.accountId ?? null;
    if (!accountId) {
      const fallbackAccount = await prisma.connectedAccount.findFirst({
        where: { platform: "YOUTUBE", status: "CONNECTED" },
        orderBy: { updatedAt: "desc" },
      });
      accountId = fallbackAccount?.id ?? null;
    }

    if (!accountId) {
      throw new PlatformApiError({
        message:
          "No connected YouTube channel found. Connect your channel in the Accounts page first.",
        code: "NO_CONNECTED_ACCOUNT",
        retryable: false,
      });
    }

    const { accessToken, scopes } = await getValidGoogleAccessToken(accountId);

    // Anti-duplicate & resumable session recovery guard
    const existingJob = await prisma.publishJob.findUnique({
      where: { id: input.jobId },
      select: {
        remotePostId: true,
        remoteContainerId: true,
        attemptCount: true,
        createdAt: true,
      },
    });
    if (existingJob?.remotePostId) {
      const reconciled = await checkExistingVideoStatus(existingJob.remotePostId, accessToken);
      if (reconciled) return reconciled;
    }

    if (!fs.existsSync(input.filePath)) {
      throw new PlatformApiError({
        message: "Local video file not found on disk.",
        code: "MISSING_MEDIA_FILE",
        retryable: false,
      });
    }

    const stat = fs.statSync(/*turbopackIgnore: true*/ input.filePath);
    const metadata = buildYouTubeUploadMetadata(input);

    const emitProgress = (
      stage: "INITIALIZING" | "UPLOADING_VIDEO" | "UPLOADING_THUMBNAIL" | "UPLOADING_CAPTIONS" | "FINALIZING",
      bytesUploaded: number,
      bytesPerSec: number,
      percent: number
    ) => {
      if (!input.onProgress) return;
      Promise.resolve(
        input.onProgress({
          jobId: input.jobId,
          stage,
          bytesUploaded,
          totalBytes: stat.size,
          bytesPerSec,
          percent: Math.max(0, Math.min(100, Math.round(percent))),
          updatedAt: new Date().toISOString(),
        })
      ).catch(() => null);
    };

    emitProgress("INITIALIZING", 0, 0, 5);

    // 1. Resume existing YouTube session URL if available, otherwise start a new resumable session
    let uploadUrl: string | null = existingJob?.remoteContainerId ?? null;
    let startOffset = 0;
    let videoId: string | null = null;

    if (uploadUrl) {
      const probe = await probeResumableUploadOffset(uploadUrl, stat.size, accessToken);
      if (probe.kind === "completed") {
        videoId = probe.videoId;
      } else if (probe.kind === "resume") {
        startOffset = probe.nextOffset;
        const ratio = stat.size > 0 ? startOffset / stat.size : 0;
        emitProgress("UPLOADING_VIDEO", startOffset, 0, 8 + ratio * 77);
      } else {
        // Session expired on Google's side — clear and create a fresh session
        uploadUrl = null;
        await prisma.publishJob.update({
          where: { id: input.jobId },
          data: { remoteContainerId: null },
        });
      }
    }

    // Before starting a new session on retry, check if the video already landed on YouTube
    // (guards against network drop right after final chunk reached YouTube)
    if (!videoId && !uploadUrl && existingJob && existingJob.attemptCount > 1) {
      const alreadyOnYouTube = await findRecentUploadedYouTubeVideo({
        accessToken,
        expectedTitle: metadata.snippet.title,
        createdAfter: existingJob.createdAt,
      }).catch(() => null);
      if (alreadyOnYouTube) {
        videoId = alreadyOnYouTube;
      }
    }

    if (!videoId && !uploadUrl) {
      const initRes = await fetchWithTimeout(YT_UPLOAD_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(stat.size),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify({
          snippet: metadata.snippet,
          status: metadata.status,
        }),
      });

      if (!initRes.ok) {
        throw await parseGoogleApiError(initRes, "YouTube upload init failed");
      }

      const location = initRes.headers.get("location");
      if (!location) {
        throw new PlatformApiError({
          message: "YouTube did not return a resumable upload session Location header.",
          code: "MISSING_UPLOAD_LOCATION",
          retryable: true,
        });
      }
      uploadUrl = location;

      // Persist resumable session URI before sending bytes so disconnects resume mid-file
      await prisma.publishJob.update({
        where: { id: input.jobId },
        data: { accountId, remoteContainerId: uploadUrl },
      });
    }

    // 2. Upload video in 8 MiB resumable chunks with real throughput telemetry
    let avgSpeed = 0;
    if (!videoId && uploadUrl) {
      try {
        videoId = await uploadFileResumableChunks({
          filePath: input.filePath,
          totalBytes: stat.size,
          uploadUrl,
          accessToken,
          startOffset,
          onChunkUploaded: ({ bytesUploaded, totalBytes, bytesPerSec }) => {
            avgSpeed = bytesPerSec;
            const ratio = totalBytes > 0 ? bytesUploaded / totalBytes : 1;
            emitProgress("UPLOADING_VIDEO", bytesUploaded, bytesPerSec, 8 + ratio * 77);
          },
        });
      } catch (err) {
        if (err instanceof PlatformApiError && err.code === "UPLOAD_SESSION_EXPIRED") {
          await prisma.publishJob
            .update({ where: { id: input.jobId }, data: { remoteContainerId: null } })
            .catch(() => null);
        }
        throw err;
      }
    }

    if (!videoId) {
      throw new PlatformApiError({
        message: "YouTube upload finished without returning a video ID.",
        code: "MISSING_VIDEO_ID",
        retryable: false,
      });
    }

    const remoteUrl = buildYouTubeRemoteUrl(videoId, {
      durationMs: input.durationMs,
      width: input.width,
      height: input.height,
    });

    // Persist remotePostId and clear resumable session URI immediately
    await prisma.publishJob.update({
      where: { id: input.jobId },
      data: {
        accountId,
        remoteContainerId: null,
        remotePostId: videoId,
        publishedUrl: remoteUrl,
      },
    });

    const notes: string[] = [
      metadata.isFutureSchedule
        ? `Scheduled natively on YouTube for ${metadata.status.publishAt}.`
        : "Published on YouTube.",
    ];

    // 3. Optional custom thumbnail (non-fatal if channel is not phone-verified)
    const shouldUploadThumb = input.platformOptions.uploadThumbnail !== false;
    const thumbCandidate = input.thumbnail16x9Path || input.thumbnail9x16Path;
    if (shouldUploadThumb && thumbCandidate) {
      emitProgress("UPLOADING_THUMBNAIL", stat.size, avgSpeed, 90);
      const thumbNote = await uploadOptionalThumbnail(videoId, thumbCandidate, accessToken).catch(
        (e: unknown) => `Thumbnail skipped: ${e instanceof Error ? e.message : "unknown error"}`
      );
      if (thumbNote) notes.push(thumbNote);
    }

    // 4. Optional .srt captions (only if youtube.force-ssl scope was granted)
    const shouldUploadCaptions = Boolean(input.platformOptions.uploadCaptions);
    if (shouldUploadCaptions && input.subtitlePath) {
      if (scopes.includes(YOUTUBE_CAPTION_SCOPE)) {
        emitProgress("UPLOADING_CAPTIONS", stat.size, avgSpeed, 96);
        const captionNote = await uploadOptionalCaption(
          videoId,
          input.subtitlePath,
          metadata.snippet.defaultLanguage ?? "id",
          accessToken
        ).catch(
          (e: unknown) => `Captions skipped: ${e instanceof Error ? e.message : "unknown error"}`
        );
        if (captionNote) notes.push(captionNote);
      } else {
        notes.push("Captions skipped (reconnect with youtube.force-ssl scope to enable .srt).");
      }
    }

    // 5. Optional playlist assignment (only if youtube.force-ssl scope was granted)
    const playlistId = extractYouTubePlaylistId(input.platformOptions.playlistId);
    if (playlistId) {
      if (scopes.includes(YOUTUBE_CAPTION_SCOPE)) {
        const playlistNote = await addVideoToYouTubePlaylist({
          videoId,
          playlistId,
          accessToken,
        }).catch(
          (e: unknown) => `Playlist skipped: ${e instanceof Error ? e.message : "unknown error"}`
        );
        if (playlistNote) notes.push(playlistNote);
      } else {
        notes.push(
          "Playlist skipped (reconnect with youtube.force-ssl scope to assign playlists)."
        );
      }
    }

    emitProgress("FINALIZING", stat.size, avgSpeed, 100);

    return {
      status: metadata.isFutureSchedule ? "PLATFORM_SCHEDULED" : "PUBLISHED",
      remoteId: videoId,
      remoteUrl,
      message: notes.join(" "),
    };
  },
};
