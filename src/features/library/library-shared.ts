import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import type { ScannedHubzProject } from "@/features/hubz-importer/scanner";

export type LibraryVideoItem = {
  id: string;
  sourceProjectSlug: string | null;
  season?: string | null;
  originalName: string;
  storagePath: string;
  thumbnail9x16Path: string | null;
  thumbnail16x9Path: string | null;
  subtitlePath: string | null;
  sizeBytes: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  kit: ParsedHubzKit | null;
  jobCount: number;
  publishedPlatforms?: string[];
  createdAt: string;
};

export const PLATFORM_CHIP_META: Record<string, { short: string; cls: string }> = {
  YOUTUBE: { short: "YT", cls: "brand-yt" },
  FACEBOOK: { short: "FB", cls: "brand-fb" },
  INSTAGRAM: { short: "IG", cls: "brand-ig" },
  TIKTOK: { short: "TT", cls: "brand-tt" },
};

export type ScanResult = {
  rootPath: string;
  exists: boolean;
  projects: ScannedHubzProject[];
};

export type ReelFilter = "ALL" | "UNSCHEDULED" | "SCHEDULED";
export type FormatFilter = "ALL" | "SHORT" | "LONG";

export const FORMAT_FILTER_LABELS: Record<FormatFilter, string> = {
  ALL: "All formats",
  SHORT: "Short-form (≤3m)",
  LONG: "Long-form (>3m)",
};

export const REEL_FILTER_TABS: Array<{ id: ReelFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "UNSCHEDULED", label: "Not scheduled" },
  { id: "SCHEDULED", label: "Has jobs" },
];

export const REEL_PAGE_SIZE_LABELS: Record<string, string> = {
  "12": "12 / page",
  "24": "24 / page",
  "48": "48 / page",
};
