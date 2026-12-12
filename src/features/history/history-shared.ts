import type {
  KitMetadataDraft,
  MetadataChangelogEntry,
  MetadataFieldKey,
} from "./metadata-sync";

export type HistoryJobItem = {
  id: string;
  videoId?: string;
  platform: string;
  status: string;
  lastErrorMessage?: string | null;
  title: string | null;
  displayTitle: string;
  caption: string;
  remotePostId: string | null;
  publishedUrl: string | null;
  effectiveDateIso: string;
  sourceProjectSlug: string | null;
  durationMs: number | null;
  isLandscape?: boolean;
  thumbnailPath: string | null;
  selectedThumbnailPath?: string | null;
  hasLocalThumbnail: boolean;
  youtubeTags: string[];
  kitDraft: KitMetadataDraft | null;
  kitUpdatedAtIso?: string | null;
  metadataUpdatedAtIso?: string | null;
  changelog: MetadataChangelogEntry[];
  tikTokModeBadge: { label: string; title: string } | null;
  commentBadge: { label: string; cls: string; muted?: boolean; title?: string } | null;
  fbStoryBadge: { label: string; cls: string; muted?: boolean; title?: string } | null;
};

export type BatchSyncSnapshotItem = {
  id: string;
  platform: string;
  durationMs: number | null;
  displayTitle: string;
  changedFields: MetadataFieldKey[];
  titleDiff: { before: string; after: string } | null;
  captionDiff: { before: string; after: string } | null;
  tagsDiff: { before: string[]; after: string[] } | null;
  status: "pending" | "syncing" | "ok" | "failed";
  error?: string;
};

export type PlatformTab = "ALL" | "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "TIKTOK";
export type StatusFilter = "ALL" | "PUBLISHED" | "PLATFORM_SCHEDULED" | "DRIFT" | "FAILED" | "CANCELLED";

export const PLATFORM_TABS: Array<{ id: PlatformTab; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "YOUTUBE", label: "YouTube" },
  { id: "FACEBOOK", label: "Facebook" },
  { id: "INSTAGRAM", label: "Instagram" },
  { id: "TIKTOK", label: "TikTok" },
];
