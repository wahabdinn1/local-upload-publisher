import type { HubzThumbnailVariant, ParsedHubzKit } from "@/features/hubz-importer/parser";
import { safeJsonParse } from "@/lib/utils";

export type RemoteEditablePlatform = "YOUTUBE" | "FACEBOOK";

export type KitMetadataDraft = {
  title: string;
  titleVariants: string[];
  thumbnailVariants?: HubzThumbnailVariant[];
  caption: string;
  tags: string[];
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
  };
  after: {
    title: string | null;
    caption: string;
    tags?: string[];
  };
  note?: string | null;
};

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").replace(/\r\n/g, "\n").trim();
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim())
    .filter(Boolean);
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
