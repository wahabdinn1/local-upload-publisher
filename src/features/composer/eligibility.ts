import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import type { Platform } from "@/server/platforms/types";
import { isLongFormDuration } from "@/server/publishing/validation";

export type EligibilityVideo = {
  id: string;
  publishedPlatforms: string[];
  durationMs?: number | null;
};

export type ReadyVideoEntry<T extends EligibilityVideo> = {
  video: T;
  pendingPlatforms: Platform[];
  skippedPlatforms: Platform[];
  deniedPlatforms: Platform[];
};

export type CompletedVideoEntry<T extends EligibilityVideo> = {
  video: T;
  skippedPlatforms: Platform[];
};

export type IneligibleVideoEntry<T extends EligibilityVideo> = {
  video: T;
  deniedPlatforms: Platform[];
};

export function isShortFormOnlyPlatform(platform: Platform): boolean {
  return platform === "INSTAGRAM" || platform === "TIKTOK";
}

export function isPlatformDeniedForVideo(
  video: Pick<EligibilityVideo, "durationMs">,
  platform: Platform
): boolean {
  return (
    isShortFormOnlyPlatform(platform) &&
    isLongFormDuration(video.durationMs)
  );
}

export function canAnyVideoUsePlatform(
  videos: EligibilityVideo[],
  platform: Platform
): boolean {
  return videos.some(
    (video) =>
      !video.publishedPlatforms.includes(platform) &&
      !isPlatformDeniedForVideo(video, platform)
  );
}

const PLATFORM_ORDER: readonly Platform[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"];

export function prunePlatformsForSelection(
  selectedPlatforms: Platform[],
  selectedVideos: EligibilityVideo[]
): Platform[] {
  if (selectedVideos.length === 0) return selectedPlatforms;
  const hasAnyLongForm = selectedVideos.some((v) => isLongFormDuration(v.durationMs));
  if (!hasAnyLongForm) return selectedPlatforms;
  const pruned = selectedPlatforms.filter(
    (p) => !isShortFormOnlyPlatform(p) || canAnyVideoUsePlatform(selectedVideos, p)
  );
  return pruned.length === selectedPlatforms.length ? selectedPlatforms : pruned;
}

export function syncPlatformsForSelection(opts: {
  selectedPlatforms: Platform[];
  autoPrunedPlatforms: Platform[];
  selectedVideos: EligibilityVideo[];
}): {
  selectedPlatforms: Platform[];
  autoPrunedPlatforms: Platform[];
  restoredPlatforms: Platform[];
} {
  const { selectedPlatforms, autoPrunedPlatforms, selectedVideos } = opts;
  if (selectedVideos.length === 0) {
    return { selectedPlatforms, autoPrunedPlatforms, restoredPlatforms: [] };
  }

  const nextSelectedSet = new Set<Platform>(selectedPlatforms);
  const nextAutoPrunedSet = new Set<Platform>(autoPrunedPlatforms);
  const restoredPlatforms: Platform[] = [];

  for (const p of autoPrunedPlatforms) {
    if (isShortFormOnlyPlatform(p) && canAnyVideoUsePlatform(selectedVideos, p)) {
      nextSelectedSet.add(p);
      nextAutoPrunedSet.delete(p);
      restoredPlatforms.push(p);
    }
  }

  const hasAnyLongForm = selectedVideos.some((v) => isLongFormDuration(v.durationMs));
  if (hasAnyLongForm) {
    for (const p of Array.from(nextSelectedSet)) {
      if (isShortFormOnlyPlatform(p) && !canAnyVideoUsePlatform(selectedVideos, p)) {
        nextSelectedSet.delete(p);
        nextAutoPrunedSet.add(p);
      }
    }
  }

  const orderedSelected = PLATFORM_ORDER.filter((p) => nextSelectedSet.has(p));
  const orderedAutoPruned = PLATFORM_ORDER.filter((p) => nextAutoPrunedSet.has(p));
  return {
    selectedPlatforms: orderedSelected,
    autoPrunedPlatforms: orderedAutoPruned,
    restoredPlatforms,
  };
}

export function partitionVideosByEligibility<T extends EligibilityVideo>(
  videos: T[],
  selectedPlatforms: Platform[]
): {
  ready: ReadyVideoEntry<T>[];
  completed: CompletedVideoEntry<T>[];
  ineligible: IneligibleVideoEntry<T>[];
} {
  if (selectedPlatforms.length === 0) {
    return {
      ready: videos.map((video) => ({
        video,
        pendingPlatforms: [],
        skippedPlatforms: [],
        deniedPlatforms: [],
      })),
      completed: [],
      ineligible: [],
    };
  }

  const ready: ReadyVideoEntry<T>[] = [];
  const completed: CompletedVideoEntry<T>[] = [];
  const ineligible: IneligibleVideoEntry<T>[] = [];

  for (const video of videos) {
    const publishedSet = new Set(video.publishedPlatforms);
    const skippedPlatforms = selectedPlatforms.filter((p) => publishedSet.has(p));
    const deniedPlatforms = selectedPlatforms.filter(
      (p) => !publishedSet.has(p) && isPlatformDeniedForVideo(video, p)
    );
    const pendingPlatforms = selectedPlatforms.filter(
      (p) => !publishedSet.has(p) && !isPlatformDeniedForVideo(video, p)
    );

    if (pendingPlatforms.length > 0) {
      ready.push({ video, pendingPlatforms, skippedPlatforms, deniedPlatforms });
    } else if (skippedPlatforms.length > 0) {
      completed.push({ video, skippedPlatforms });
    } else {
      ineligible.push({ video, deniedPlatforms });
    }
  }

  return { ready, completed, ineligible };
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
