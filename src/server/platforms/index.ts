import { validateForPlatform } from "../publishing/validation";
import { facebookAdapter } from "./facebook";
import { instagramAdapter } from "./instagram";
import type { Platform, PlatformAdapter, PublishInput, PublishResult } from "./types";
import { youtubeAdapter } from "./youtube";

function createTikTokAssistedAdapter(): PlatformAdapter {
  return {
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
    async publishOrSchedule(): Promise<PublishResult> {
      return {
        status: "ACTION_REQUIRED",
        message:
          "Ready for assisted upload via TikTok Web Scheduler (caption, hashtags, pinned comment, and local file prepared).",
      };
    },
  };
}

export { youtubeAdapter, facebookAdapter, instagramAdapter };
export const tiktokAdapter = createTikTokAssistedAdapter();

export function getPlatformAdapter(platform: Platform): PlatformAdapter {
  switch (platform) {
    case "YOUTUBE":
      return youtubeAdapter;
    case "FACEBOOK":
      return facebookAdapter;
    case "INSTAGRAM":
      return instagramAdapter;
    case "TIKTOK":
      return tiktokAdapter;
  }
}
