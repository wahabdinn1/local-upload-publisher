import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import { utcToJakartaLocalInput } from "@/lib/time";
import type { Platform } from "@/server/platforms/types";
import { isLongFormDuration } from "@/server/publishing/validation";

export type ComposerVideo = {
  id: string;
  sourceProjectSlug: string | null;
  season?: string | null;
  originalName: string;
  thumbnail9x16Path: string | null;
  thumbnail16x9Path: string | null;
  subtitlePath: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  kit: ParsedHubzKit | null;
  publishedPlatforms: string[];
};

export type AccountOption = {
  id: string;
  platform: string;
  displayName: string;
  scopes?: string;
};

export type VideoDraft = {
  youtubeTitle: string;
  facebookTitle: string;
  youtubeCaption: string;
  facebookCaption: string;
  instagramCaption: string;
  tiktokCaption: string;
  tiktokPublishMode: "DIRECT_POST" | "INBOX_DRAFT";
  youtubeTags: string;
  youtubePlaylistId: string;
  attributionText: string;
  pinnedComment: string;
  autoPostComment: boolean;
  facebookPostMode: "REELS" | "VIDEO";
  autoPostFbStory: boolean;
  fbStoryStartOffsetSec: string;
  instagramShareToFeed: boolean;
  youtubeUploadCaptions: boolean;
  youtubeUploadThumbnail: boolean;
  youtubeThumbnailPath: string;
  facebookThumbnailPath: string;
};

export function defaultStartWib(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const base = utcToJakartaLocalInput(tomorrow).slice(0, 10);
  return `${base}T18:30`;
}

export function buildInitialDraft(
  video: ComposerVideo,
  defaultTikTokMode: "DIRECT_POST" | "INBOX_DRAFT"
): VideoDraft {
  const over90s = video.durationMs != null && video.durationMs > 90_000;
  const isLongForm = isLongFormDuration(video.durationMs);
  const defaultTitle =
    video.kit?.titleVariants[0] ||
    video.kit?.projectTitle ||
    video.originalName.replace(/\.[^.]+$/, "");
  const isLandscape =
    video.width != null && video.height != null && video.width > video.height;
  const kitThumbs = (video.kit?.thumbnailVariants ?? []).filter((t) =>
    Boolean(t.path && t.path.trim())
  );
  const defaultThumbPath =
    kitThumbs[0]?.path ||
    (isLandscape
      ? video.thumbnail16x9Path || video.thumbnail9x16Path
      : video.thumbnail9x16Path || video.thumbnail16x9Path) ||
    "";
  return {
    youtubeTitle: defaultTitle,
    facebookTitle: defaultTitle,
    youtubeCaption:
      video.kit?.youtubeCaption ||
      video.kit?.socialCaption ||
      "Short video description #Shorts",
    facebookCaption:
      video.kit?.facebookCaption ||
      video.kit?.socialCaption ||
      video.kit?.youtubeCaption ||
      "Short video caption",
    instagramCaption:
      video.kit?.instagramCaption ||
      video.kit?.socialCaption ||
      video.kit?.youtubeCaption ||
      "Short video caption",
    tiktokCaption:
      video.kit?.tiktokCaption ||
      video.kit?.socialCaption ||
      video.kit?.instagramCaption ||
      video.kit?.youtubeCaption ||
      "Short video caption",
    tiktokPublishMode: defaultTikTokMode,
    youtubeTags: video.kit?.youtubeTags.join(", ") || "",
    youtubePlaylistId: "",
    attributionText: video.kit?.attributionText || "",
    pinnedComment: video.kit?.pinnedComment || "",
    autoPostComment: Boolean(video.kit?.pinnedComment?.trim()),
    facebookPostMode: over90s ? "VIDEO" : "REELS",
    autoPostFbStory: !isLongForm,
    fbStoryStartOffsetSec: "0",
    instagramShareToFeed: true,
    youtubeUploadCaptions: Boolean(video.subtitlePath),
    youtubeUploadThumbnail: Boolean(
      defaultThumbPath || video.thumbnail16x9Path || video.thumbnail9x16Path
    ),
    youtubeThumbnailPath: defaultThumbPath,
    facebookThumbnailPath: defaultThumbPath,
  };
}

export const PLATFORM_SHORT_LABEL: Record<string, string> = {
  YOUTUBE: "YT",
  FACEBOOK: "FB",
  INSTAGRAM: "IG",
  TIKTOK: "TT",
};

export const ALL_PLATFORMS: Platform[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"];
export type SectionId = "ready" | "channels" | "cadence";

// Grid-rows height animation; content stays mounted so opening never remounts inputs.
export function Section({
  open,
  children,
}: {
  open: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      inert={!open || undefined}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows] duration-200 ease-out ${
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export const INTERVAL_LABELS: Record<string, string> = {
  "0": "Same time",
  "5": "Every 5 minutes",
  "10": "Every 10 minutes",
  "15": "Every 15 minutes",
  "30": "Every 30 minutes",
  "60": "Every 1 hour",
  "360": "Every 6 hours",
  "720": "Every 12 hours",
  "1440": "Every 1 day (24h)",
  "2880": "Every 2 days (48h)",
  "10080": "Every 7 days (Weekly)",
};

export const FB_MODE_LABELS: Record<"REELS" | "VIDEO", string> = {
  REELS: "Facebook Reels API (strict 3 to 90s)",
  VIDEO: "Page Video Fallback (> 90s supported)",
};

export const TT_MODE_LABELS: Record<"DIRECT_POST" | "INBOX_DRAFT", string> = {
  DIRECT_POST: "Direct Post (video.publish: posts with caption)",
  INBOX_DRAFT: "Inbox Drafts (video.upload: finish in TikTok app)",
};
