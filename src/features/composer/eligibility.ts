import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import type { Platform } from "@/server/platforms/types";

export type EligibilityVideo = {
  id: string;
  publishedPlatforms: string[];
};

export type ReadyVideoEntry<T extends EligibilityVideo> = {
  video: T;
  pendingPlatforms: Platform[];
  skippedPlatforms: Platform[];
};

export type CompletedVideoEntry<T extends EligibilityVideo> = {
  video: T;
  skippedPlatforms: Platform[];
};

export function partitionVideosByEligibility<T extends EligibilityVideo>(
  videos: T[],
  selectedPlatforms: Platform[]
): {
  ready: ReadyVideoEntry<T>[];
  completed: CompletedVideoEntry<T>[];
} {
  if (selectedPlatforms.length === 0) {
    return {
      ready: videos.map((video) => ({
        video,
        pendingPlatforms: [],
        skippedPlatforms: [],
      })),
      completed: [],
    };
  }

  const ready: ReadyVideoEntry<T>[] = [];
  const completed: CompletedVideoEntry<T>[] = [];

  for (const video of videos) {
    const publishedSet = new Set(video.publishedPlatforms);
    const pendingPlatforms = selectedPlatforms.filter((p) => !publishedSet.has(p));
    const skippedPlatforms = selectedPlatforms.filter((p) => publishedSet.has(p));

    if (pendingPlatforms.length > 0) {
      ready.push({ video, pendingPlatforms, skippedPlatforms });
    } else {
      completed.push({ video, skippedPlatforms });
    }
  }

  return { ready, completed };
}

export function countEligibleJobs<T extends EligibilityVideo>(
  activeReadyEntries: ReadyVideoEntry<T>[]
): number {
  return activeReadyEntries.reduce((sum, entry) => sum + entry.pendingPlatforms.length, 0);
}

export type PlatformDraftCopyInput = {
  youtubeTitle: string;
  facebookTitle: string;
  youtubeCaption: string;
  facebookCaption: string;
  instagramCaption: string;
  tiktokCaption: string;
};

export function resolvePlatformDraftCopy(
  draft: PlatformDraftCopyInput,
  kit: Pick<
    ParsedHubzKit,
    "youtubeHashtags" | "facebookHashtags" | "instagramHashtags" | "tiktokHashtags" | "socialHashtags"
  > | null,
  platform: Platform
): { title: string | null; caption: string; hashtags: string } {
  if (platform === "YOUTUBE") {
    return {
      title: draft.youtubeTitle,
      caption: draft.youtubeCaption,
      hashtags: kit?.youtubeHashtags.join(" ") ?? "",
    };
  }
  if (platform === "FACEBOOK") {
    const fbTags = kit?.facebookHashtags.length ? kit.facebookHashtags : kit?.socialHashtags;
    return {
      title: draft.facebookTitle,
      caption: draft.facebookCaption,
      hashtags: fbTags?.join(" ") ?? "",
    };
  }
  if (platform === "TIKTOK") {
    const ttTags = kit?.tiktokHashtags.length ? kit.tiktokHashtags : kit?.socialHashtags;
    return {
      title: null,
      caption: draft.tiktokCaption,
      hashtags: ttTags?.join(" ") ?? "",
    };
  }
  const igTags = kit?.instagramHashtags.length ? kit.instagramHashtags : kit?.socialHashtags;
  return {
    title: null,
    caption: draft.instagramCaption,
    hashtags: igTags?.join(" ") ?? "",
  };
}

export function applyVariantToInstagramCaption(
  currentCaption: string,
  variant: string,
  allVariants: string[]
): string {
  const cleanVariant = variant.trim();
  if (!cleanVariant) return currentCaption;
  const trimmed = currentCaption.trim();
  if (!trimmed) return cleanVariant;

  for (const existing of allVariants) {
    const cleanExisting = existing.trim();
    if (!cleanExisting) continue;
    if (trimmed === cleanExisting) return cleanVariant;
    if (trimmed.startsWith(`${cleanExisting}\n`)) {
      const rest = trimmed.slice(cleanExisting.length).replace(/^\n+/, "");
      return rest ? `${cleanVariant}\n\n${rest}` : cleanVariant;
    }
  }
  return `${cleanVariant}\n\n${trimmed}`;
}
