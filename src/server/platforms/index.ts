import { facebookAdapter } from "./facebook";
import { instagramAdapter } from "./instagram";
import { tiktokAdapter } from "./tiktok";
import type { Platform, PlatformAdapter } from "./types";
import { youtubeAdapter } from "./youtube";

export { youtubeAdapter, facebookAdapter, instagramAdapter, tiktokAdapter };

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
