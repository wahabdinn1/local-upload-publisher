import type { Platform, ValidationIssue } from "../platforms/types";

export type ValidationCandidate = {
  platform: Platform;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  title?: string | null;
  caption: string;
  attributionText?: string | null;
  scheduledAt: Date;
  now?: Date;
  platformOptions?: Record<string, unknown>;
};

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const LONGFORM_MIN_DURATION_SEC = 180;

export function isLongFormDuration(durationMs: number | null | undefined): boolean {
  return durationMs != null && durationMs > LONGFORM_MIN_DURATION_SEC * 1000;
}

export function resolveQueuedJobStatus(opts: {
  platform: Platform;
  accountId: string | null | undefined;
  scheduledAt: Date;
  nowMs?: number;
}): "ACTION_REQUIRED" | "READY" | "SCHEDULED" {
  const nowMs = opts.nowMs ?? Date.now();
  const leadMs = opts.scheduledAt.getTime() - nowMs;

  if (opts.platform === "TIKTOK" && !opts.accountId) {
    return "ACTION_REQUIRED";
  }
  // YouTube supports native publishAt for any slot
  if (opts.platform === "YOUTUBE" && opts.accountId) {
    return "READY";
  }
  // Facebook supports native scheduled_publish_time >= 10m ahead or immediate publish <= 2m;
  // slots between 2m and 10m must wait locally as SCHEDULED to avoid premature live publish
  if (
    opts.platform === "FACEBOOK" &&
    opts.accountId &&
    (leadMs <= 2 * MINUTE_MS || leadMs >= 10 * MINUTE_MS)
  ) {
    return "READY";
  }
  if (opts.platform === "TIKTOK" && opts.accountId && leadMs <= 2 * MINUTE_MS) {
    return "READY";
  }
  return "SCHEDULED";
}

export function validateForPlatform(input: ValidationCandidate): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const now = input.now ?? new Date();
  const leadMs = input.scheduledAt.getTime() - now.getTime();
  const durationSec = input.durationMs != null ? input.durationMs / 1000 : null;
  const fullCaption = input.attributionText
    ? `${input.caption}\n\n${input.attributionText}`.trim()
    : input.caption;
  const opts = input.platformOptions ?? {};

  if (input.platform === "YOUTUBE") {
    if (!input.title || input.title.trim().length === 0) {
      issues.push({
        level: "error",
        code: "YT_TITLE_REQUIRED",
        message: "YouTube requires a video title.",
      });
    } else if (input.title.length > 100) {
      issues.push({
        level: "error",
        code: "YT_TITLE_TOO_LONG",
        message: `YouTube title max length is 100 characters (currently ${input.title.length}).`,
      });
    }
    if (fullCaption.length > 5000) {
      issues.push({
        level: "error",
        code: "YT_DESC_TOO_LONG",
        message: `YouTube description max length is 5,000 characters (currently ${fullCaption.length}).`,
      });
    }
    if (durationSec != null && durationSec > LONGFORM_MIN_DURATION_SEC) {
      issues.push({
        level: "warning",
        code: "YT_EXCEEDS_SHORTS_180S",
        message: `Duration ${durationSec.toFixed(1)}s exceeds the ${LONGFORM_MIN_DURATION_SEC}s YouTube Shorts limit; it will upload as a standard video.`,
      });
    }
    if (leadMs < -MINUTE_MS) {
      issues.push({
        level: "warning",
        code: "YT_SCHEDULE_PAST",
        message: "Scheduled time is in the past — YouTube will publish immediately instead of using publishAt.",
      });
    }
  }

  if (input.platform === "FACEBOOK") {
    const postMode = (opts.postMode as string | undefined) ?? "REELS";
    if (postMode === "REELS") {
      if (durationSec != null && (durationSec < 3 || durationSec > 90)) {
        issues.push({
          level: "error",
          code: "FB_REELS_DURATION_90S",
          message: `Facebook Reels API enforces a strict 3–90s limit (this video is ${durationSec.toFixed(1)}s). Switch to Page Video Fallback or trim to ≤ 90s.`,
          suggestedAction: "FALLBACK_PAGE_VIDEO",
        });
      }
      if (leadMs < 10 * MINUTE_MS || leadMs > 29 * DAY_MS) {
        issues.push({
          level: "warning",
          code: "FB_REELS_SCHEDULE_WINDOW",
          message: "Facebook Reels native scheduling must be between 10 minutes and 29 days ahead.",
        });
      }
    } else {
      if (leadMs < 10 * MINUTE_MS || leadMs > 180 * DAY_MS) {
        issues.push({
          level: "warning",
          code: "FB_VIDEO_SCHEDULE_WINDOW",
          message: "Facebook Page Video native scheduling must be between 10 minutes and 6 months ahead.",
        });
      }
    }
  }

  if (input.platform === "INSTAGRAM") {
    if (durationSec != null && durationSec < 3) {
      issues.push({
        level: "error",
        code: "IG_REELS_DURATION",
        message: `Instagram Reels requires at least 3 seconds (this video is ${durationSec.toFixed(1)}s).`,
      });
    } else if (durationSec != null && durationSec > LONGFORM_MIN_DURATION_SEC) {
      issues.push({
        level: "error",
        code: "IG_LONGFORM_DENIED",
        message: `Instagram is disabled for long-form videos over ${LONGFORM_MIN_DURATION_SEC}s (this video is ${durationSec.toFixed(1)}s). Uncheck Instagram to schedule on other platforms.`,
      });
    } else if (durationSec != null && durationSec > 90) {
      issues.push({
        level: "warning",
        code: "IG_REELS_OVER_90S_DISTRIBUTION",
        message: `Duration ${durationSec.toFixed(1)}s is accepted by Instagram Reels (max ${LONGFORM_MIN_DURATION_SEC}s), though Reels tab distribution favors ≤ 90s.`,
      });
    }
    if (fullCaption.length > 2200) {
      issues.push({
        level: "error",
        code: "IG_CAPTION_TOO_LONG",
        message: `Instagram caption max length is 2,200 characters (currently ${fullCaption.length}).`,
      });
    }
  }

  if (input.platform === "TIKTOK") {
    if (fullCaption.length > 2200) {
      issues.push({
        level: "error",
        code: "TIKTOK_CAPTION_TOO_LONG",
        message: `TikTok caption max length is 2,200 characters (currently ${fullCaption.length}).`,
      });
    }
    if (durationSec != null && durationSec > LONGFORM_MIN_DURATION_SEC) {
      issues.push({
        level: "error",
        code: "TIKTOK_LONGFORM_DENIED",
        message: `TikTok is disabled for long-form videos over ${LONGFORM_MIN_DURATION_SEC}s (this video is ${durationSec.toFixed(1)}s). Uncheck TikTok to schedule on other platforms.`,
      });
    } else if (durationSec != null && durationSec < 3) {
      issues.push({
        level: "warning",
        code: "TIKTOK_DURATION_LIMIT",
        message: `TikTok video uploads recommend at least 3 seconds (this video is ${durationSec.toFixed(1)}s).`,
      });
    }
    if (opts.mode !== "INBOX_DRAFT" && opts.mode !== "DIRECT_POST") {
      issues.push({
        level: "warning",
        code: "TIKTOK_ASSISTED_WORKFLOW",
        message:
          "No connected TikTok account — job will queue in Assisted Mode (1-click caption copy via TikTok Web Scheduler). Connect TikTok in Accounts for Direct Post or Inbox Draft uploads.",
        suggestedAction: "MANUAL_ACTION",
      });
    }
  }

  return issues;
}
