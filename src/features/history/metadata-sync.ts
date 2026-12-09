import type { HubzThumbnailVariant, ParsedHubzKit } from "@/features/hubz-importer/parser";
import { safeJsonParse } from "@/lib/utils";
import { sanitizeYouTubeTags } from "@/lib/youtube-tags";

export type RemoteEditablePlatform = "YOUTUBE" | "FACEBOOK";

export type KitMetadataDraft = {
  title: string;
  titleVariants: string[];
  thumbnailVariants?: HubzThumbnailVariant[];
  caption: string;
  tags: string[];
};

export type QueuedKitDraft = KitMetadataDraft & {
  pinnedComment: string;
};

export type QueuedMetadataFieldKey = "title" | "caption" | "tags" | "pinnedComment";

export type QueuedJobKitDiff = {
  hasChanges: boolean;
  changedFields: QueuedMetadataFieldKey[];
  title: { before: string; after: string; changed: boolean };
  caption: { before: string; after: string; changed: boolean };
  tags: { before: string[]; after: string[]; changed: boolean };
  pinnedComment: { before: string; after: string; changed: boolean };
};

export type MetadataFieldKey = "title" | "caption" | "tags";

export type MetadataDiff = {
  hasChanges: boolean;
  changedFields: MetadataFieldKey[];
  title: { before: string; after: string; changed: boolean };
  caption: { before: string; after: string; changed: boolean };
  tags: { before: string[]; after: string[]; changed: boolean };
};

export type MetadataChangelogEntry = {
  updatedAt: string;
  source: "manual" | "kit_sync";
  fields: Array<"title" | "caption" | "tags" | "thumbnail">;
  before: {
    title: string | null;
    caption: string;
    tags?: string[];
    thumbnailLabel?: string | null;
  };
  after: {
    title: string | null;
    caption: string;
    tags?: string[];
    thumbnailLabel?: string | null;
  };
  titleVariantLabel?: string | null;
  thumbnailVariantLabel?: string | null;
  note?: string | null;
};

export function resolveKitExperimentLabels(
  importedKitJson: string | null | undefined,
  opts: {
    title?: string | null;
    thumbnailPath?: string | null;
  }
): {
  titleVariantLabel: string | null;
  thumbnailVariantLabel: string | null;
} {
  const kit = safeJsonParse<Partial<ParsedHubzKit>>(importedKitJson);
  if (!kit || typeof kit !== "object") {
    return { titleVariantLabel: null, thumbnailVariantLabel: null };
  }

  let titleVariantLabel: string | null = null;
  const cleanTitle = normalizeText(opts.title);
  if (cleanTitle && Array.isArray(kit.titleVariants)) {
    const idx = kit.titleVariants.findIndex(
      (v) => typeof v === "string" && normalizeText(v).toLowerCase() === cleanTitle.toLowerCase()
    );
    if (idx >= 0) {
      titleVariantLabel = `Variant ${idx + 1}`;
    }
  }

  let thumbnailVariantLabel: string | null = null;
  const cleanThumb = (opts.thumbnailPath ?? "").trim().replace(/\\/g, "/");
  if (cleanThumb && Array.isArray(kit.thumbnailVariants)) {
    const matched = kit.thumbnailVariants.find((v) => {
      if (!v || typeof v !== "object") return false;
      const vPath = typeof v.path === "string" ? v.path.trim().replace(/\\/g, "/") : "";
      const vFile =
        typeof v.file === "string"
          ? v.file.trim()
          : typeof (v as { filename?: unknown }).filename === "string"
            ? String((v as { filename?: unknown }).filename).trim()
            : "";
      return (
        (vPath && vPath === cleanThumb) ||
        (vFile && (cleanThumb.endsWith(`/${vFile}`) || cleanThumb === vFile))
      );
    });
    if (matched && typeof matched.label === "string" && matched.label.trim()) {
      thumbnailVariantLabel = matched.label.trim();
    }
  }

  return { titleVariantLabel, thumbnailVariantLabel };
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").replace(/\r\n/g, "\n").trim();
}

function normalizeTags(tags: unknown): string[] {
  return sanitizeYouTubeTags(tags);
}

export function extractKitDraftForPlatform(
  importedKitJson: string | null | undefined,
  platform: string,
  fallbackTitle = ""
): KitMetadataDraft | null {
  if (platform !== "YOUTUBE" && platform !== "FACEBOOK") return null;
  const kit = safeJsonParse<Partial<ParsedHubzKit>>(importedKitJson);
  if (!kit || typeof kit !== "object") return null;

  const maxTitleLen = platform === "YOUTUBE" ? 100 : 255;
  const rawVariants = Array.isArray(kit.titleVariants)
    ? kit.titleVariants
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().slice(0, maxTitleLen))
        .filter(Boolean)
    : [];
  const titleVariants = Array.from(new Set(rawVariants));
  const rawTitle =
    titleVariants[0] ||
    kit.projectTitle?.trim().slice(0, maxTitleLen) ||
    fallbackTitle.trim().slice(0, maxTitleLen);

  const thumbnailVariants = Array.isArray(kit.thumbnailVariants)
    ? kit.thumbnailVariants.filter(
        (v): v is HubzThumbnailVariant =>
          Boolean(v) &&
          typeof v === "object" &&
          typeof v.label === "string" &&
          typeof (v.file ?? (v as { filename?: unknown }).filename) === "string" &&
          typeof v.path === "string" &&
          v.path.trim().length > 0
      )
    : [];

  if (platform === "YOUTUBE") {
    const caption = normalizeText(kit.youtubeCaption || kit.socialCaption);
    const title = rawTitle;
    const tags = normalizeTags(kit.youtubeTags);
    if (!title && !caption && tags.length === 0) return null;
    return {
      title,
      titleVariants,
      ...(thumbnailVariants.length > 0 ? { thumbnailVariants } : {}),
      caption,
      tags,
    };
  }

  const caption = normalizeText(
    kit.facebookCaption || kit.socialCaption || kit.youtubeCaption
  );
  const title = rawTitle;
  if (!title && !caption) return null;
  return {
    title,
    titleVariants,
    ...(thumbnailVariants.length > 0 ? { thumbnailVariants } : {}),
    caption,
    tags: [],
  };
}

export function extractQueuedKitDraftForPlatform(
  importedKitJson: string | null | undefined,
  platform: string,
  fallbackTitle = ""
): QueuedKitDraft | null {
  const kit = safeJsonParse<Partial<ParsedHubzKit>>(importedKitJson);
  if (!kit || typeof kit !== "object") return null;

  if (platform === "YOUTUBE" || platform === "FACEBOOK") {
    const base = extractKitDraftForPlatform(importedKitJson, platform, fallbackTitle);
    if (!base) return null;
    return {
      ...base,
      pinnedComment: normalizeText(kit.pinnedComment),
    };
  }

  if (platform === "INSTAGRAM") {
    const caption = normalizeText(
      kit.instagramCaption || kit.socialCaption || kit.facebookCaption || kit.youtubeCaption
    );
    const pinnedComment = normalizeText(kit.pinnedComment);
    if (!caption && !pinnedComment) return null;
    return {
      title: "",
      titleVariants: [],
      caption,
      tags: [],
      pinnedComment,
    };
  }

  if (platform === "TIKTOK") {
    const caption = normalizeText(
      kit.tiktokCaption || kit.socialCaption || kit.instagramCaption || kit.youtubeCaption
    );
    if (!caption) return null;
    return {
      title: "",
      titleVariants: [],
      caption,
      tags: [],
      pinnedComment: "",
    };
  }

  return null;
}

export function computeQueuedJobKitDiff(
  queued: {
    title: string | null;
    caption: string;
    tags?: string[];
    pinnedComment?: string | null;
  },
  draft: {
    title?: string | null;
    titleVariants?: string[];
    caption: string;
    tags?: string[];
    pinnedComment?: string | null;
  },
  platform: string
): QueuedJobKitDiff {
  const supportsTitle = platform === "YOUTUBE" || platform === "FACEBOOK";
  const supportsPinnedComment =
    platform === "YOUTUBE" || platform === "FACEBOOK" || platform === "INSTAGRAM";

  let titleDiff = { before: "", after: "", changed: false };
  let captionDiff = { before: "", after: "", changed: false };
  let tagsDiff = { before: [] as string[], after: [] as string[], changed: false };

  if (supportsTitle) {
    const base = computeMetadataDiff(
      { title: queued.title, caption: queued.caption, tags: queued.tags },
      {
        title: draft.title ?? null,
        titleVariants: draft.titleVariants,
        caption: draft.caption,
        tags: draft.tags,
      },
      platform as RemoteEditablePlatform
    );
    titleDiff = base.title;
    captionDiff = base.caption;
    tagsDiff = base.tags;
  } else {
    const liveCaption = normalizeText(queued.caption);
    const draftCaption = normalizeText(draft.caption).slice(0, 2200);
    captionDiff = {
      before: liveCaption,
      after: draftCaption,
      changed: liveCaption !== draftCaption,
    };
  }

  const beforePinned = supportsPinnedComment ? normalizeText(queued.pinnedComment) : "";
  const afterPinned = supportsPinnedComment ? normalizeText(draft.pinnedComment) : "";
  const pinnedChanged = supportsPinnedComment && beforePinned !== afterPinned;

  const changedFields: QueuedMetadataFieldKey[] = [];
  if (titleDiff.changed) changedFields.push("title");
  if (captionDiff.changed) changedFields.push("caption");
  if (tagsDiff.changed) changedFields.push("tags");
  if (pinnedChanged) changedFields.push("pinnedComment");

  return {
    hasChanges: changedFields.length > 0,
    changedFields,
    title: titleDiff,
    caption: captionDiff,
    tags: tagsDiff,
    pinnedComment: {
      before: beforePinned,
      after: afterPinned,
      changed: pinnedChanged,
    },
  };
}

export function computeMetadataDiff(
  live: { title: string | null; caption: string; tags?: string[] },
  draft: { title: string | null; titleVariants?: string[]; caption: string; tags?: string[] },
  platform: RemoteEditablePlatform
): MetadataDiff {
  const maxTitleLen = platform === "YOUTUBE" ? 100 : 255;
  const liveTitle = normalizeText(live.title);
  const draftTitle = normalizeText(draft.title).slice(0, maxTitleLen);
  const normalizedVariants = (draft.titleVariants ?? [])
    .map((v) => normalizeText(v).slice(0, maxTitleLen))
    .filter(Boolean);
  const matchesAnyVariant =
    normalizedVariants.length > 0 && normalizedVariants.includes(liveTitle);
  const effectiveAfterTitle = matchesAnyVariant ? liveTitle : draftTitle;
  const liveCaption = normalizeText(live.caption);
  const draftCaption = normalizeText(draft.caption).slice(0, 5000);

  const titleChanged = liveTitle !== effectiveAfterTitle;
  const captionChanged = liveCaption !== draftCaption;

  let tagsChanged = false;
  const liveTags = platform === "YOUTUBE" ? normalizeTags(live.tags) : [];
  const draftTags = platform === "YOUTUBE" ? normalizeTags(draft.tags) : [];
  if (platform === "YOUTUBE") {
    tagsChanged =
      liveTags.length !== draftTags.length ||
      liveTags.some((tag, idx) => tag.toLowerCase() !== draftTags[idx]?.toLowerCase());
  }

  const changedFields: MetadataFieldKey[] = [];
  if (titleChanged) changedFields.push("title");
  if (captionChanged) changedFields.push("caption");
  if (tagsChanged) changedFields.push("tags");

  return {
    hasChanges: changedFields.length > 0,
    changedFields,
    title: { before: liveTitle, after: effectiveAfterTitle, changed: titleChanged },
    caption: { before: liveCaption, after: draftCaption, changed: captionChanged },
    tags: { before: liveTags, after: draftTags, changed: tagsChanged },
  };
}

export function readMetadataChangelog(
  platformOptionsJson: string | null | undefined
): MetadataChangelogEntry[] {
  const parsed = safeJsonParse<{ metadataChangelog?: unknown }>(platformOptionsJson);
  if (!parsed || !Array.isArray(parsed.metadataChangelog)) return [];
  return parsed.metadataChangelog
    .filter(
      (item): item is MetadataChangelogEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as MetadataChangelogEntry).updatedAt === "string" &&
        Array.isArray((item as MetadataChangelogEntry).fields)
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function readMetadataUpdatedAt(
  platformOptionsJson: string | null | undefined
): string | null {
  const parsed = safeJsonParse<{ metadataUpdatedAt?: unknown }>(platformOptionsJson);
  if (typeof parsed?.metadataUpdatedAt === "string" && parsed.metadataUpdatedAt.trim()) {
    return parsed.metadataUpdatedAt.trim();
  }
  return null;
}

/**
 * Returns true when a kit diff should trigger "Needs sync" badges and header
 * notifications. If the user already edited/synced this live post at or after
 * the latest kit update (`metadataUpdatedAt >= kitUpdatedAt`), intentional
 * manual customizations are respected until the local kit changes again.
 */
export function isKitDriftActionable(
  diff: { hasChanges: boolean } | null | undefined,
  timestamps?: {
    metadataUpdatedAtIso?: string | null;
    kitUpdatedAtIso?: string | null;
  }
): boolean {
  if (!diff?.hasChanges) return false;
  const metaMs = timestamps?.metadataUpdatedAtIso
    ? Date.parse(timestamps.metadataUpdatedAtIso)
    : Number.NaN;
  const kitMs = timestamps?.kitUpdatedAtIso
    ? Date.parse(timestamps.kitUpdatedAtIso)
    : Number.NaN;
  if (Number.isFinite(metaMs) && Number.isFinite(kitMs) && metaMs >= kitMs) {
    return false;
  }
  return true;
}

export function appendMetadataChangelog(
  currentOptions: Record<string, unknown>,
  entry: MetadataChangelogEntry,
  maxEntries = 20
): MetadataChangelogEntry[] {
  const existing = Array.isArray(currentOptions.metadataChangelog)
    ? (currentOptions.metadataChangelog as MetadataChangelogEntry[])
    : [];
  return [entry, ...existing].slice(0, maxEntries);
}
