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
    if (durationSec != null && durationSec > 180) {
      issues.push({
        level: "warning",
        code: "YT_EXCEEDS_SHORTS_180S",
        message: `Duration ${durationSec.toFixed(1)}s exceeds the 180s YouTube Shorts limit; it will upload as a standard video.`,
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
    if (durationSec != null && (durationSec < 3 || durationSec > 900)) {
      issues.push({
        level: "error",
        code: "IG_REELS_DURATION",
        message: `Instagram Reels API supports 3 seconds to 15 minutes (this video is ${durationSec.toFixed(1)}s).`,
      });
    } else if (durationSec != null && durationSec > 90) {
      issues.push({
        level: "warning",
        code: "IG_REELS_OVER_90S_DISTRIBUTION",
        message: `Duration ${durationSec.toFixed(1)}s is accepted by Instagram Reels API (max 15m), though Reels tab distribution favors ≤ 90s.`,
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
    issues.push({
      level: "warning",
      code: "TIKTOK_ASSISTED_WORKFLOW",
      message:
        "TikTok MVP uses Assisted Mode (Action Required) via TikTok Web Scheduler because unaudited Direct Post clients are locked to SELF_ONLY.",
      suggestedAction: "MANUAL_ACTION",
    });
  }

  return issues;
}
