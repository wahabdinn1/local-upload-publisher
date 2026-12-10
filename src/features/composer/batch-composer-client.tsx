"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  RotateCcw,
  Search,
  Send,
} from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import {
  ThumbnailVariantPicker,
  type ThumbnailVariantOption,
} from "@/components/thumbnail-variant-picker";
import {
  applyVariantToInstagramCaption,
  canAnyVideoUsePlatform,
  isShortFormOnlyPlatform,
  partitionVideosByEligibility,
  prunePlatformsForSelection,
  resolvePlatformDraftCopy,
  syncPlatformsForSelection,
} from "./eligibility";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { ParsedHubzKit } from "@/features/hubz-importer/parser";
import {
  formatDurationMs,
  jakartaLocalInputToUtc,
  utcToJakartaLocalInput,
} from "@/lib/time";
import type { Platform } from "@/server/platforms/types";
import { isLongFormDuration, validateForPlatform } from "@/server/publishing/validation";
import {
  computeBatchSlotDates,
  detectSlotCollisions,
  findNextOpenStartWib,
  type OccupiedScheduleSlot,
  resolvePresetStartWib,
  resolveTodayStartWib,
  SCHEDULE_PRESETS,
  type SchedulePreset,
  type SlotCollision,
} from "./schedule-slots";

type ComposerVideo = {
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

type AccountOption = {
  id: string;
  platform: string;
  displayName: string;
  scopes?: string;
};

type VideoDraft = {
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

function defaultStartWib(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const base = utcToJakartaLocalInput(tomorrow).slice(0, 10);
  return `${base}T18:30`;
}

function buildInitialDraft(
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

const PLATFORM_SHORT_LABEL: Record<string, string> = {
  YOUTUBE: "YT",
  FACEBOOK: "FB",
  INSTAGRAM: "IG",
  TIKTOK: "TT",
};

const ALL_PLATFORMS: Platform[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"];
type SectionId = "ready" | "channels" | "cadence";

// Grid-rows height animation; content stays mounted so opening never remounts inputs.
function Section({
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

const INTERVAL_LABELS: Record<string, string> = {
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

const FB_MODE_LABELS: Record<"REELS" | "VIDEO", string> = {
  REELS: "Facebook Reels API (strict 3 to 90s)",
  VIDEO: "Page Video Fallback (> 90s supported)",
};

const TT_MODE_LABELS: Record<"DIRECT_POST" | "INBOX_DRAFT", string> = {
  DIRECT_POST: "Direct Post (video.publish: posts with caption)",
  INBOX_DRAFT: "Inbox Drafts (video.upload: finish in TikTok app)",
};

export function BatchComposerClient({
  videos,
  accounts,
  occupiedSlots = [],
  initialSelectedIds,
  initialPlatform = null,
  initialDate = null,
  defaultYoutubeCategoryId = "27",
}: {
  videos: ComposerVideo[];
  accounts: AccountOption[];
  occupiedSlots?: OccupiedScheduleSlot[];
  initialSelectedIds: string[];
  initialPlatform?: Platform | null;
  initialDate?: string | null;
  defaultYoutubeCategoryId?: string;
}) {
  const router = useRouter();
  // Picker starts open; channels and cadence start collapsed so the rail stays compact.
  // Deterministic defaults avoid a hydration flash from viewport-dependent state.
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    ready: true,
    channels: false,
    cadence: false,
  });
  const toggleSection = (id: SectionId) =>
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [ineligibleExpanded, setIneligibleExpanded] = useState(false);
  const [formatFilter, setFormatFilter] = useState<"ALL" | "SHORT" | "LONG">("ALL");
  const [seasonFilter, setSeasonFilter] = useState<string>("ALL");
  const [videoSearch, setVideoSearch] = useState("");
  const [activeTabByVideo, setActiveTabByVideo] = useState<Record<string, string>>({});
  const [videoOrder, setVideoOrder] = useState<string[]>(() => {
    const validPre = initialSelectedIds.filter((id) => videos.some((v) => v.id === id));
    const rest = videos.map((v) => v.id).filter((id) => !validPre.includes(id));
    return [...validPre, ...rest];
  });
  const [draggedVideoId, setDraggedVideoId] = useState<string | null>(null);
  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>(() => {
    if (initialSelectedIds.length > 0) {
      return initialSelectedIds.filter((id) => videos.some((v) => v.id === id));
    }
    return videos.slice(0, 20).map((v) => v.id);
  });
  const [selectedPlatforms, setSelectedPlatforms] = useState<Platform[]>(() => {
    if (initialPlatform) {
      return [initialPlatform];
    }
    const connected = ALL_PLATFORMS.filter((p) => accounts.some((a) => a.platform === p));
    const base: Platform[] =
      connected.length > 0 ? connected : ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"];
    const initialVideos =
      initialSelectedIds.length > 0
        ? videos.filter((v) => initialSelectedIds.includes(v.id))
        : videos.slice(0, 20);
    const pruned = prunePlatformsForSelection(base, initialVideos);
    return pruned.length > 0 ? pruned : ["YOUTUBE", "FACEBOOK"];
  });
  const [autoPrunedPlatforms, setAutoPrunedPlatforms] = useState<Platform[]>(() => {
    if (initialPlatform) return [];
    const connected = ALL_PLATFORMS.filter((p) => accounts.some((a) => a.platform === p));
    const base: Platform[] =
      connected.length > 0 ? connected : ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"];
    const initialVideos =
      initialSelectedIds.length > 0
        ? videos.filter((v) => initialSelectedIds.includes(v.id))
        : videos.slice(0, 20);
    const pruned = prunePlatformsForSelection(base, initialVideos);
    return base.filter((p) => !pruned.includes(p));
  });
  const [excludedPlatformsByVideo, setExcludedPlatformsByVideo] = useState<
    Record<string, Platform[]>
  >({});
  const [customScheduleByVideo, setCustomScheduleByVideo] = useState<Record<string, string>>({});
  const [selectedAccountByPlatform, setSelectedAccountByPlatform] = useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    for (const p of ALL_PLATFORMS) {
      const first = accounts.find((a) => a.platform === p);
      if (first) initial[p] = first.id;
    }
    return initial;
  });
  const [scheduleMode, setScheduleMode] = useState<"now" | "scheduled">("scheduled");
  const [nowAnchorUtc, setNowAnchorUtc] = useState<Date>(() => new Date());
  const [startWib, setStartWib] = useState<string>(() =>
    initialDate ? `${initialDate}T18:30` : defaultStartWib()
  );
  const [fallbackUtc] = useState<Date>(() => new Date(Date.now() + 24 * 60 * 60 * 1000));
  const [intervalMinutes, setIntervalMinutes] = useState<number>(1440);
  const [lastScheduledInterval, setLastScheduledInterval] = useState<number>(1440);
  const [cadenceDays, setCadenceDays] = useState<number[] | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const defaultTikTokMode: "DIRECT_POST" | "INBOX_DRAFT" = accounts.some(
    (a) => a.platform === "TIKTOK" && (a.scopes ?? "").includes("video.publish")
  )
    ? "DIRECT_POST"
    : "INBOX_DRAFT";

  const [drafts, setDrafts] = useState<Record<string, VideoDraft>>(() => {
    const map: Record<string, VideoDraft> = {};
    for (const v of videos) {
      map[v.id] = buildInitialDraft(v, defaultTikTokMode);
    }
    return map;
  });

  const orderedVideos = useMemo(() => {
    const map = new Map(videos.map((v) => [v.id, v]));
    return videoOrder
      .map((id) => map.get(id))
      .filter((v): v is ComposerVideo => Boolean(v));
  }, [videos, videoOrder]);

  const {
    ready: readyEntries,
    completed: completedEntries,
    ineligible: ineligibleEntries,
  } = useMemo(
    () => partitionVideosByEligibility(orderedVideos, selectedPlatforms),
    [orderedVideos, selectedPlatforms]
  );

  const activeEntries = useMemo(
    () => readyEntries.filter((entry) => selectedVideoIds.includes(entry.video.id)),
    [readyEntries, selectedVideoIds]
  );

  const selectedVideos = useMemo(
    () => orderedVideos.filter((v) => selectedVideoIds.includes(v.id)),
    [orderedVideos, selectedVideoIds]
  );

  const hasLongFormSelected = useMemo(
    () => selectedVideos.some((v) => isLongFormDuration(v.durationMs)),
    [selectedVideos]
  );

  const hasShortFormSelected = useMemo(
    () => selectedVideos.some((v) => !isLongFormDuration(v.durationMs)),
    [selectedVideos]
  );
  const isMixedBatch = hasLongFormSelected && hasShortFormSelected;

  const selectablePlatforms = useMemo(
    () =>
      ALL_PLATFORMS.filter(
        (p) =>
          !isShortFormOnlyPlatform(p) ||
          (canAnyVideoUsePlatform(orderedVideos, p) &&
            (!hasLongFormSelected || canAnyVideoUsePlatform(selectedVideos, p)))
      ),
    [orderedVideos, hasLongFormSelected, selectedVideos]
  );

  const availableSeasons = useMemo(() => {
    const set = new Set<string>();
    for (const { video } of readyEntries) {
      if (video.season) set.add(video.season);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [readyEntries]);

  const filteredReadyEntries = useMemo(() => {
    const q = videoSearch.trim().toLowerCase();
    return readyEntries.filter(({ video }) => {
      if (formatFilter === "SHORT" && isLongFormDuration(video.durationMs)) return false;
      if (formatFilter === "LONG" && !isLongFormDuration(video.durationMs)) return false;
      if (seasonFilter !== "ALL" && video.season !== seasonFilter) return false;
      if (!q) return true;
      const slug = (video.sourceProjectSlug ?? "").toLowerCase();
      const season = (video.season ?? "").toLowerCase();
      const name = video.originalName.toLowerCase();
      const title = (video.kit?.titleVariants[0] ?? video.kit?.projectTitle ?? "").toLowerCase();
      return slug.includes(q) || season.includes(q) || name.includes(q) || title.includes(q);
    });
  }, [readyEntries, formatFilter, seasonFilter, videoSearch]);

  function applyVideoSelection(nextIds: string[]) {
    setSelectedVideoIds(nextIds);
    const nextSet = new Set(nextIds);
    const nextVideos = orderedVideos.filter((v) => nextSet.has(v.id));
    const synced = syncPlatformsForSelection({
      selectedPlatforms,
      autoPrunedPlatforms,
      selectedVideos: nextVideos,
    });
    setSelectedPlatforms(synced.selectedPlatforms);
    setAutoPrunedPlatforms(synced.autoPrunedPlatforms);
    if (synced.restoredPlatforms.length > 0) {
      const names = synced.restoredPlatforms
        .map((p) => PLATFORM_SHORT_LABEL[p] ?? p)
        .join(", ");
      toast.info(`Re-enabled ${names} for short-form videos in this batch.`);
    }
  }

  function selectAllReady() {
    const ids = filteredReadyEntries.map((r) => r.video.id);
    applyVideoSelection(Array.from(new Set([...selectedVideoIds, ...ids])));
  }

  function clearAllReady() {
    const idSet = new Set(filteredReadyEntries.map((r) => r.video.id));
    applyVideoSelection(selectedVideoIds.filter((id) => !idSet.has(id)));
  }

  function selectOnlyPlatform(p: Platform) {
    setSelectedPlatforms([p]);
    setAutoPrunedPlatforms([]);
  }

  function moveVideo(id: string, direction: -1 | 1) {
    setVideoOrder((prev) => {
      const visibleIds = filteredReadyEntries.map((r) => r.video.id);
      const visIdx = visibleIds.indexOf(id);
      const targetVisIdx = visIdx + direction;
      if (visIdx === -1 || targetVisIdx < 0 || targetVisIdx >= visibleIds.length) {
        return prev;
      }
      const targetId = visibleIds[targetVisIdx];
      const next = [...prev];
      const fromIdx = next.indexOf(id);
      const toIdx = next.indexOf(targetId);
      [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
      return next;
    });
  }

  function reorderByDrop(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    setVideoOrder((prev) => {
      const next = prev.filter((id) => id !== sourceId);
      const targetIdx = next.indexOf(targetId);
      if (targetIdx === -1) return prev;
      next.splice(targetIdx, 0, sourceId);
      return next;
    });
  }

  function toggleVideo(id: string) {
    const nextIds = selectedVideoIds.includes(id)
      ? selectedVideoIds.filter((x) => x !== id)
      : [...selectedVideoIds, id];
    applyVideoSelection(nextIds);
  }

  function togglePlatform(p: Platform) {
    setAutoPrunedPlatforms((prev) => prev.filter((x) => x !== p));
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  }

  function toggleVideoPlatform(videoId: string, platform: Platform) {
    setExcludedPlatformsByVideo((prev) => {
      const current = prev[videoId] ?? [];
      const next = current.includes(platform)
        ? current.filter((p) => p !== platform)
        : [...current, platform];
      if (next.length === 0) {
        const rest = { ...prev };
        delete rest[videoId];
        return rest;
      }
      return { ...prev, [videoId]: next };
    });
  }

  function setVideoCustomSchedule(videoId: string, wibValue: string | null) {
    setCustomScheduleByVideo((prev) => {
      if (!wibValue) {
        const rest = { ...prev };
        delete rest[videoId];
        return rest;
      }
      return { ...prev, [videoId]: wibValue };
    });
  }

  function updateDraft(videoId: string, patch: Partial<VideoDraft>) {
    setDrafts((prev) => ({
      ...prev,
      [videoId]: { ...prev[videoId], ...patch },
    }));
  }

  const computedSchedule = useMemo(() => {
    let baseUtc: Date;
    if (scheduleMode === "now") {
      baseUtc = nowAnchorUtc;
    } else {
      try {
        baseUtc = jakartaLocalInputToUtc(startWib);
      } catch {
        baseUtc = fallbackUtc;
      }
    }
    const slotDates = computeBatchSlotDates({
      baseUtc,
      count: activeEntries.length,
      intervalMinutes,
      cadenceDays: scheduleMode === "scheduled" ? cadenceDays : null,
    });
    return activeEntries.map((entry, idx) => {
      const excluded = new Set(excludedPlatformsByVideo[entry.video.id] ?? []);
      const effectivePlatforms = entry.pendingPlatforms.filter((p) => !excluded.has(p));
      const customWib = customScheduleByVideo[entry.video.id];
      let slotDate = slotDates[idx] ?? baseUtc;
      let hasCustomSchedule = false;
      if (customWib) {
        try {
          slotDate = jakartaLocalInputToUtc(customWib);
          hasCustomSchedule = true;
        } catch {
          // keep cadence slot if custom input is incomplete
        }
      }
      return {
        video: entry.video,
        eligiblePlatforms: entry.pendingPlatforms,
        pendingPlatforms: effectivePlatforms,
        excludedPlatforms: entry.pendingPlatforms.filter((p) => excluded.has(p)),
        skippedPlatforms: entry.skippedPlatforms,
        deniedPlatforms: entry.deniedPlatforms,
        scheduledAtUtc: slotDate,
        hasCustomSchedule,
        customWib: customWib ?? null,
      };
    });
  }, [
    activeEntries,
    excludedPlatformsByVideo,
    customScheduleByVideo,
    scheduleMode,
    nowAnchorUtc,
    startWib,
    intervalMinutes,
    cadenceDays,
    fallbackUtc,
  ]);

  const slotCollisions = useMemo<SlotCollision[]>(() => {
    return detectSlotCollisions(
      computedSchedule
        .filter((item) => scheduleMode === "scheduled" || item.hasCustomSchedule)
        .map((item) => ({
          videoId: item.video.id,
          platforms: item.pendingPlatforms,
          scheduledAtUtc: item.scheduledAtUtc,
        })),
      occupiedSlots
    );
  }, [scheduleMode, computedSchedule, occupiedSlots]);

  const collisionsByVideoId = useMemo(() => {
    const map = new Map<string, SlotCollision[]>();
    for (const c of slotCollisions) {
      const list = map.get(c.videoId) ?? [];
      list.push(c);
      map.set(c.videoId, list);
    }
    return map;
  }, [slotCollisions]);

  function applySchedulePreset(preset: SchedulePreset) {
    setScheduleMode("scheduled");
    setStartWib(resolvePresetStartWib(preset));
    setIntervalMinutes(preset.intervalMinutes);
    setLastScheduledInterval(preset.intervalMinutes);
    setCadenceDays(preset.cadenceDays);
    setActivePresetId(preset.id);
    toast.success(`Applied preset: ${preset.label}.`);
  }

  function shiftToOpenSlot() {
    const nextStart = findNextOpenStartWib({
      startWib,
      plannedEntries: computedSchedule.map((item) => ({
        videoId: item.video.id,
        platforms: item.pendingPlatforms,
      })),
      intervalMinutes,
      cadenceDays,
      occupiedSlots,
    });
    if (!nextStart) {
      toast.warning("No collision-free slot found within the next 30 days.");
      return;
    }
    setStartWib(nextStart);
    toast.success(`Shifted schedule to ${nextStart.replace("T", " ")} WIB.`);
  }

  const totalJobCount = useMemo(
    () => computedSchedule.reduce((sum, item) => sum + item.pendingPlatforms.length, 0),
    [computedSchedule]
  );

  const hasConnectedTikTokAccount = useMemo(
    () => accounts.some((a) => a.platform === "TIKTOK"),
    [accounts]
  );

  const totalBlockingErrorCount = useMemo(() => {
    let count = 0;
    for (const { video, pendingPlatforms, scheduledAtUtc } of computedSchedule) {
      const d = drafts[video.id];
      if (!d) continue;
      for (const platform of pendingPlatforms) {
        const { title, caption } = resolvePlatformDraftCopy(d, video.kit, platform);
        const issues = validateForPlatform({
          platform,
          durationMs: video.durationMs,
          width: video.width,
          height: video.height,
          title,
          caption,
          attributionText: d.attributionText,
          scheduledAt: scheduledAtUtc,
          platformOptions:
            platform === "FACEBOOK"
              ? { postMode: d.facebookPostMode }
              : platform === "TIKTOK"
                ? { mode: hasConnectedTikTokAccount ? d.tiktokPublishMode : "ASSISTED" }
                : {},
        });
        count += issues.filter((i) => i.level === "error").length;
      }
    }
    return count;
  }, [computedSchedule, drafts, hasConnectedTikTokAccount]);

  const exceedsBatchLimit = totalJobCount > 100;

  async function handleSubmit() {
    if (totalJobCount === 0) {
      toast.error("Select at least one eligible video and target channel.");
      return;
    }
    if (exceedsBatchLimit) {
      toast.error("Maximum 100 jobs per batch. Uncheck some videos or target channels.");
      return;
    }
    if (totalBlockingErrorCount > 0) {
      toast.error("Fix blocking validation errors on the selected cards before queuing.");
      return;
    }

    const submitBaseUtc = scheduleMode === "now" ? new Date() : null;
    const jobsPayload = [];
    for (let idx = 0; idx < computedSchedule.length; idx++) {
      const { video, pendingPlatforms, scheduledAtUtc, hasCustomSchedule } = computedSchedule[idx];
      const effectiveScheduledUtc =
        !hasCustomSchedule && submitBaseUtc
          ? new Date(submitBaseUtc.getTime() + idx * intervalMinutes * 60 * 1000)
          : scheduledAtUtc;
      const d = drafts[video.id];
      for (const platform of pendingPlatforms) {
        const chosenId = selectedAccountByPlatform[platform];
        const account =
          (chosenId ? accounts.find((a) => a.id === chosenId && a.platform === platform) : null) ??
          accounts.find((a) => a.platform === platform);
        const { title, caption, hashtags } = resolvePlatformDraftCopy(d, video.kit, platform);

        const shouldAutoComment = d.autoPostComment && Boolean(d.pinnedComment.trim());
        const fbStoryOffset = Math.max(0, Math.floor(Number(d.fbStoryStartOffsetSec) || 0));
        const platformOptions: Record<string, unknown> =
          platform === "YOUTUBE"
            ? {
                tags: d.youtubeTags
                  .split(",")
                  .map((t) => t.trim())
                  .filter(Boolean),
                ...(d.youtubePlaylistId.trim()
                  ? { playlistId: d.youtubePlaylistId.trim() }
                  : {}),
                categoryId: defaultYoutubeCategoryId,
                defaultLanguage: video.kit?.language ?? "id",
                selfDeclaredMadeForKids: false,
                uploadCaptions: d.youtubeUploadCaptions,
                uploadThumbnail: d.youtubeUploadThumbnail,
                ...(d.youtubeUploadThumbnail && d.youtubeThumbnailPath
                  ? { thumbnailPath: d.youtubeThumbnailPath }
                  : {}),
                autoPostComment: shouldAutoComment,
              }
            : platform === "FACEBOOK"
              ? {
                  postMode: d.facebookPostMode,
                  ...(d.facebookPostMode === "VIDEO" &&
                  d.facebookThumbnailPath &&
                  ((video.width != null && video.height != null && video.width > video.height) ||
                    (video.kit?.thumbnailVariants?.filter((t) => Boolean(t.path?.trim())).length ??
                      0) > 1)
                    ? { thumbnailPath: d.facebookThumbnailPath }
                    : {}),
                  autoPostComment: shouldAutoComment,
                  autoPostFbStory: d.autoPostFbStory,
                  ...(d.autoPostFbStory
                    ? {
                        fbStoryDelayMinutes: 5,
                        fbStoryMaxDurationSec: 30,
                        ...(fbStoryOffset > 0 ? { fbStoryStartOffsetSec: fbStoryOffset } : {}),
                      }
                    : {}),
                }
              : platform === "INSTAGRAM"
                ? {
                    shareToFeed: d.instagramShareToFeed,
                    thumbOffsetMs: 1000,
                    autoPostComment: shouldAutoComment,
                  }
                : { mode: account ? d.tiktokPublishMode : "ASSISTED" };

        jobsPayload.push({
          videoId: video.id,
          platform,
          accountId: account?.id ?? null,
          title,
          caption,
          hashtags: hashtags || null,
          attributionText: d.attributionText || null,
          pinnedComment: d.pinnedComment || null,
          privacy: "PUBLIC" as const,
          platformOptions,
          scheduledAtUtc: effectiveScheduledUtc.toISOString(),
          timezone: "Asia/Jakarta",
        });
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobs: jobsPayload }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        count?: number;
        error?: string;
        validationErrors?: Array<{ message: string }>;
      };
      if (!res.ok) {
        if (data.validationErrors?.length) {
          toast.error(data.validationErrors[0].message);
        } else {
          toast.error(data.error ?? "Failed to schedule batch.");
        }
        return;
      }
      toast.success(`Scheduled ${data.count} jobs into the queue.`);
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.push("/queue");
      router.refresh();
    } catch {
      toast.error("Network error while scheduling batch.");
    } finally {
      setSubmitting(false);
    }
  }

  if (videos.length === 0) {
    return (
      <div className="neo-card p-12 text-center space-y-3">
        <h1 className="text-2xl font-bold text-foreground">No videos in library yet</h1>
        <p className="text-sm text-muted-foreground">
          Import your generated projects from the Library page first.
        </p>
        <div className="pt-2">
          <Button size="sm" nativeButton={false} render={<Link href="/library" />}>
            Open library
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7 pb-24 xl:pb-0">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Batch compose
          </h1>
          <p className="text-sm text-muted-foreground">
            Pick videos, set a staggered WIB cadence, verify per-platform metadata, and queue everything at once.
          </p>
        </div>
        <Button
          onClick={handleSubmit}
          disabled={
            submitting ||
            totalJobCount === 0 ||
            totalBlockingErrorCount > 0 ||
            exceedsBatchLimit
          }
          className="cursor-pointer font-bold"
        >
          <Send className="size-4" aria-hidden="true" />
          <span>
            {submitting
              ? scheduleMode === "now"
                ? "Queuing…"
                : "Scheduling…"
              : exceedsBatchLimit
                ? `Too many jobs (${totalJobCount} / 100 max)`
                : totalBlockingErrorCount > 0
                  ? `Fix ${totalBlockingErrorCount} blocking ${totalBlockingErrorCount === 1 ? "issue" : "issues"}`
                  : scheduleMode === "now"
                    ? `Publish now (${intervalMinutes === 0 ? "same time" : `+${intervalMinutes >= 60 ? `${intervalMinutes / 60}h` : `${intervalMinutes}m`}`}, ${totalJobCount} jobs)`
                    : `Schedule all (${intervalMinutes === 0 ? "same time" : `+${intervalMinutes >= 60 ? `${intervalMinutes / 60}h` : `${intervalMinutes}m`}`}, ${totalJobCount} jobs)`}
          </span>
        </Button>
      </div>

      {/* 2-Column Workbench */}
      <div className="grid gap-6 xl:grid-cols-[310px_minmax(0,1fr)] items-start">
        {/* Left Sticky Rail */}
        <aside className="neo-card min-w-0 divide-y-2 divide-border xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto">
          {/* 1. Video Picker (Channel-Aware 2-Group Layout) */}
          <div className="p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => toggleSection("ready")}
              aria-expanded={openSections.ready}
              className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-1.5">
                {openSections.ready ? (
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                )}
                <h2 className="text-sm font-bold text-foreground">Ready to upload</h2>
              </span>
              <span className="tabular-num rounded-base border-2 border-border bg-main px-2 py-0.5 font-mono text-xs font-bold text-main-foreground">
                {activeEntries.length} / {readyEntries.length}
              </span>
            </button>

            <Section open={openSections.ready}>
              {readyEntries.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="neutral"
                    onClick={selectAllReady}
                    disabled={filteredReadyEntries.every((r) =>
                      selectedVideoIds.includes(r.video.id)
                    )}
                    className="h-8 flex-1 cursor-pointer text-[11px] font-bold max-sm:h-9"
                  >
                    Select all
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="neutral"
                    onClick={clearAllReady}
                    disabled={
                      !filteredReadyEntries.some((r) => selectedVideoIds.includes(r.video.id))
                    }
                    className="h-8 flex-1 cursor-pointer text-[11px] font-bold max-sm:h-9"
                  >
                    Clear
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "ALL", label: "All" },
                      { id: "SHORT", label: "Short" },
                      { id: "LONG", label: "Long-form" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFormatFilter(opt.id)}
                      className={
                        formatFilter === opt.id
                          ? "h-7 rounded-base border-2 border-border bg-main px-2 text-[11px] font-bold text-main-foreground cursor-pointer"
                          : "h-7 rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {availableSeasons.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSeasonFilter("ALL")}
                      className={
                        seasonFilter === "ALL"
                          ? "h-7 rounded-base border-2 border-border bg-main px-2 text-[11px] font-bold text-main-foreground cursor-pointer"
                          : "h-7 rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                      }
                    >
                      All
                    </button>
                    {availableSeasons.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSeasonFilter(s)}
                        className={
                          seasonFilter === s
                            ? "h-7 rounded-base border-2 border-border bg-main px-2 font-mono text-[11px] font-bold text-main-foreground cursor-pointer"
                            : "h-7 rounded-base border border-border bg-secondary-background px-2 font-mono text-[11px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                        }
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}

                {readyEntries.length > 5 && (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      value={videoSearch}
                      onChange={(e) => setVideoSearch(e.target.value)}
                      placeholder="Filter videos…"
                      aria-label="Filter ready videos"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                )}
              </div>
              )}

              {readyEntries.length === 0 ? (
              <p className="rounded-base border-2 border-border bg-background px-3 py-2.5 text-xs text-muted-foreground">
                {ineligibleEntries.length > 0 && completedEntries.length === 0
                  ? "Long-form videos (> 3m) are disabled for Instagram and TikTok. Select YouTube or Facebook below."
                  : "All eligible videos are already published on the selected channels. Select another target channel below or import new projects in Library."}
              </p>
            ) : filteredReadyEntries.length === 0 ? (
              <p className="rounded-base border-2 border-border bg-background px-3 py-2.5 text-xs text-muted-foreground">
                {videoSearch.trim()
                  ? `No videos match "${videoSearch.trim()}".`
                  : "No videos match the active format or season filter."}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                {filteredReadyEntries.map((entry, filteredIdx) => {
                  const v = entry.video;
                  const checked = selectedVideoIds.includes(v.id);
                  const isDragging = draggedVideoId === v.id;
                  return (
                    <div
                      key={v.id}
                      draggable
                      onDragStart={() => setDraggedVideoId(v.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedVideoId) {
                          reorderByDrop(draggedVideoId, v.id);
                        }
                        setDraggedVideoId(null);
                      }}
                      onDragEnd={() => setDraggedVideoId(null)}
                      className={
                        isDragging
                          ? "row-interactive flex items-center gap-2 rounded-base border-2 border-dashed border-border bg-main/30 px-2 py-1.5 text-xs opacity-70"
                          : "row-interactive flex items-center gap-2 rounded-base border-2 border-border bg-background px-2 py-1.5 text-xs"
                      }
                    >
                      <span
                        className="cursor-grab text-muted-foreground active:cursor-grabbing"
                        title="Drag to reorder"
                        aria-hidden="true"
                      >
                        <GripVertical className="size-3.5" />
                      </span>
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleVideo(v.id)}
                        aria-label={`Select ${v.sourceProjectSlug ?? v.originalName}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-bold text-foreground">
                          {v.sourceProjectSlug ?? v.originalName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="tabular-num font-mono">
                            {formatDurationMs(v.durationMs)}
                          </span>
                          {isLongFormDuration(v.durationMs) && (
                            <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[10px] font-bold">
                              Long-form
                            </span>
                          )}
                          {v.publishedPlatforms.length > 0 && (
                            <span className="pill-success rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                              Done:{" "}
                              {v.publishedPlatforms
                                .map((p) => PLATFORM_SHORT_LABEL[p] ?? p)
                                .join(", ")}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveVideo(v.id, -1)}
                          disabled={filteredIdx <= 0}
                          aria-label={`Move ${v.sourceProjectSlug ?? v.originalName} up`}
                          className="flex size-7 items-center justify-center rounded-base border border-border bg-secondary-background text-foreground hover:bg-main hover:text-main-foreground disabled:opacity-35 cursor-pointer max-sm:size-9"
                        >
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveVideo(v.id, 1)}
                          disabled={filteredIdx === filteredReadyEntries.length - 1}
                          aria-label={`Move ${v.sourceProjectSlug ?? v.originalName} down`}
                          className="flex size-7 items-center justify-center rounded-base border border-border bg-secondary-background text-foreground hover:bg-main hover:text-main-foreground disabled:opacity-35 cursor-pointer max-sm:size-9"
                        >
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              )}

              {/* Group 2: Completed on selected channels (read-only visibility) */}
              {completedEntries.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setCompletedExpanded((prev) => !prev)}
                  aria-expanded={completedExpanded}
                  className="flex w-full cursor-pointer items-center justify-between rounded-base border-2 border-border bg-secondary-background px-2.5 py-1.5 text-xs font-bold text-foreground hover:bg-accent"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {completedExpanded ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    )}
                    <span>Already published ({completedEntries.length})</span>
                  </span>
                  <CheckCircle2 className="size-3.5 text-foreground" aria-hidden="true" />
                </button>

                {completedExpanded && (
                  <ul className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-0.5">
                    {completedEntries.map(({ video }) => (
                      <li
                        key={video.id}
                        className="flex items-center justify-between gap-2 rounded-base border-2 border-border bg-background px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-muted-foreground">
                          {video.sourceProjectSlug ?? video.originalName}
                        </span>
                        <span className="pill-success shrink-0 rounded-base px-1.5 py-0.5 font-sans text-[11px] font-bold">
                          {video.publishedPlatforms
                            .map((p) => PLATFORM_SHORT_LABEL[p] ?? p)
                            .join(", ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              )}

              {/* Group 3: Ineligible on selected channels (e.g. long-form when only Instagram is selected) */}
              {ineligibleEntries.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setIneligibleExpanded((prev) => !prev)}
                  aria-expanded={ineligibleExpanded}
                  className="flex w-full cursor-pointer items-center justify-between rounded-base border-2 border-border bg-secondary-background px-2.5 py-1.5 text-xs font-bold text-foreground hover:bg-accent"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {ineligibleExpanded ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    )}
                    <span>Not eligible ({ineligibleEntries.length})</span>
                  </span>
                  <AlertTriangle className="size-3.5 text-foreground" aria-hidden="true" />
                </button>

                {ineligibleExpanded && (
                  <ul className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-0.5">
                    {ineligibleEntries.map(({ video, deniedPlatforms }) => (
                      <li
                        key={video.id}
                        className="flex items-center justify-between gap-2 rounded-base border-2 border-border bg-background px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-muted-foreground">
                          {video.sourceProjectSlug ?? video.originalName}
                        </span>
                        <span className="pill-warning shrink-0 rounded-base px-1.5 py-0.5 font-sans text-[11px] font-bold">
                          {deniedPlatforms.map((p) => PLATFORM_SHORT_LABEL[p] ?? p).join(", ")} denied
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              )}
            </Section>
          </div>

          {/* 2. Target Channels */}
          <div className="p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => toggleSection("channels")}
              aria-expanded={openSections.channels}
              className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                {openSections.channels ? (
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <h2 className="text-sm font-bold text-foreground">Target channels</h2>
                <span className="truncate text-xs text-muted-foreground">
                  {selectedPlatforms.length > 0
                    ? selectedPlatforms.map((p) => PLATFORM_SHORT_LABEL[p] ?? p).join(", ")
                    : "none"}
                </span>
              </span>
              <span className="tabular-num shrink-0 rounded-base border-2 border-border bg-main px-2 py-0.5 font-mono text-xs font-bold text-main-foreground">
                {selectedPlatforms.length}
              </span>
            </button>

            <Section open={openSections.channels}>
              <div className="space-y-1.5">
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlatforms([...selectablePlatforms]);
                      setAutoPrunedPlatforms([]);
                    }}
                    disabled={selectablePlatforms.every((p) => selectedPlatforms.includes(p))}
                    className="inline-flex min-h-8 items-center cursor-pointer rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground disabled:opacity-40"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlatforms([]);
                      setAutoPrunedPlatforms([]);
                    }}
                    disabled={selectedPlatforms.length === 0}
                    className="inline-flex min-h-8 items-center cursor-pointer rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground disabled:opacity-40"
                  >
                    Clear
                  </button>
                </div>
                {isMixedBatch && (
                  <p className="rounded-base border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                    Mixed batch: short videos use all checked channels; long videos (&gt;3m) automatically skip IG &amp; TT. You can also toggle channels or time per card.
                  </p>
                )}
                <div className="space-y-1.5">
              {ALL_PLATFORMS.map((p) => {
                const checked = selectedPlatforms.includes(p);
                const isOnlyPlatform = checked && selectedPlatforms.length === 1;
                const isShortOnly = isShortFormOnlyPlatform(p);
                const hasShortCandidateInLibrary =
                  !isShortOnly || canAnyVideoUsePlatform(orderedVideos, p);
                const isSkippedForCurrentSelection =
                  isShortOnly && hasLongFormSelected && !canAnyVideoUsePlatform(selectedVideos, p);
                const isDisabled = !checked && !hasShortCandidateInLibrary;
                const platformAccounts = accounts.filter((a) => a.platform === p);
                const activeAccount =
                  platformAccounts.find((a) => a.id === selectedAccountByPlatform[p]) ??
                  platformAccounts[0];
                const accountLabels = Object.fromEntries(
                  platformAccounts.map((a) => [a.id, a.displayName])
                );

                return (
                  <div key={p} className="space-y-1">
                    <div
                      className={
                        isDisabled
                          ? "rounded-base border-2 border-border bg-background px-2.5 py-2 space-y-1 opacity-60"
                          : "row-interactive rounded-base border-2 border-border bg-background px-2.5 py-2 space-y-1"
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          className={
                            isDisabled
                              ? "flex min-w-0 flex-1 cursor-not-allowed items-center gap-2"
                              : "flex min-w-0 flex-1 cursor-pointer items-center gap-2"
                          }
                        >
                          <Checkbox
                            checked={checked}
                            disabled={isDisabled}
                            onCheckedChange={() => togglePlatform(p)}
                          />
                          <PlatformBadge platform={p} />
                        </label>
                        {!isOnlyPlatform && !isDisabled && (
                          <button
                            type="button"
                            onClick={() => selectOnlyPlatform(p)}
                            className="inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-base border border-border bg-secondary-background px-1.5 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground"
                            title={`Target only ${p}`}
                          >
                            Only
                          </button>
                        )}
                      </div>
                      <div className="truncate pl-6 text-xs font-medium text-muted-foreground">
                        {isDisabled
                          ? "Short-form only (<= 3m)"
                          : isSkippedForCurrentSelection
                            ? "Short-form only (<= 3m) · skipped for long-form"
                            : activeAccount
                              ? platformAccounts.length > 1
                                ? `${platformAccounts.length} connected accounts`
                                : activeAccount.displayName
                              : p === "TIKTOK"
                                ? "Assisted mode"
                                : "Not connected"}
                      </div>
                    </div>
                    {checked && platformAccounts.length > 1 && activeAccount && (
                      <Select
                        items={accountLabels}
                        value={activeAccount.id}
                        onValueChange={(val) => {
                          if (val) {
                            setSelectedAccountByPlatform((prev) => ({ ...prev, [p]: val }));
                          }
                        }}
                      >
                        <SelectTrigger
                          aria-label={`Select ${p} account`}
                          className="h-8 bg-secondary-background text-foreground text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {platformAccounts.map((acc) => (
                            <SelectItem key={acc.id} value={acc.id}>
                              {acc.displayName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                );
              })}
                </div>
              </div>
            </Section>
          </div>

          {/* 3. Auto-Cadence WIB Timeline */}
          <div className="p-3.5 space-y-3">
            <button
              type="button"
              onClick={() => toggleSection("cadence")}
              aria-expanded={openSections.cadence}
              className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                {openSections.cadence ? (
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <h2 className="text-sm font-bold text-foreground">Schedule cadence (WIB)</h2>
              </span>
              <span className="inline-flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                {slotCollisions.length > 0 && (
                  <span className="pill-warning rounded-base px-1.5 py-0.5 text-[10px] font-bold">
                    {slotCollisions.length} conflict{slotCollisions.length === 1 ? "" : "s"}
                  </span>
                )}
                <span>
                  {scheduleMode === "now"
                    ? `Publish now · ${INTERVAL_LABELS[String(intervalMinutes)] ?? ""}`
                    : `${cadenceDays ? "Wed/Sat" : (INTERVAL_LABELS[String(intervalMinutes)] ?? "")} · ${totalJobCount} jobs`}
                </span>
              </span>
            </button>

            <Section open={openSections.cadence}>
            <div className="space-y-2.5">
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-muted-foreground">Quick presets</div>
                <div className="flex flex-wrap gap-1.5">
                  {SCHEDULE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.hint}
                      onClick={() => applySchedulePreset(preset)}
                      className={
                        activePresetId === preset.id && scheduleMode === "scheduled"
                          ? "h-7 cursor-pointer rounded-base border-2 border-border bg-main px-2 text-[11px] font-bold text-main-foreground"
                          : "h-7 cursor-pointer rounded-base border border-border bg-background px-2 text-[11px] font-bold text-foreground hover:bg-accent"
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label="Publish timing"
                className="grid grid-cols-2 gap-1.5 rounded-base border-2 border-border bg-background p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={scheduleMode === "now"}
                  onClick={() => {
                    if (scheduleMode !== "now") {
                      setLastScheduledInterval(intervalMinutes);
                      setIntervalMinutes(10);
                    }
                    setNowAnchorUtc(new Date());
                    setCadenceDays(null);
                    setActivePresetId(null);
                    setScheduleMode("now");
                  }}
                  className={
                    scheduleMode === "now"
                      ? "h-8 rounded-base border-2 border-border bg-main text-xs font-bold text-main-foreground cursor-pointer"
                      : "h-8 rounded-base border-2 border-transparent text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                  }
                >
                  Publish now
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scheduleMode === "scheduled"}
                  onClick={() => {
                    if (scheduleMode !== "scheduled") {
                      setIntervalMinutes(lastScheduledInterval);
                    }
                    setScheduleMode("scheduled");
                  }}
                  className={
                    scheduleMode === "scheduled"
                      ? "h-8 rounded-base border-2 border-border bg-main text-xs font-bold text-main-foreground cursor-pointer"
                      : "h-8 rounded-base border-2 border-transparent text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                  }
                >
                  Schedule
                </button>
              </div>

              {scheduleMode === "scheduled" ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="start-wib" className="text-xs font-bold">
                      First publish slot (WIB)
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        setStartWib(resolveTodayStartWib(startWib));
                        setActivePresetId(null);
                      }}
                      className="inline-flex h-6 cursor-pointer items-center rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground"
                    >
                      Today
                    </button>
                  </div>
                  <Input
                    id="start-wib"
                    type="datetime-local"
                    value={startWib}
                    onChange={(e) => {
                      setStartWib(e.target.value);
                      setActivePresetId(null);
                    }}
                    className="text-xs"
                  />
                </div>
              ) : (
                <p className="rounded-base border-2 border-border bg-background px-2.5 py-2 text-xs text-muted-foreground">
                  First video queues immediately. Subsequent videos stagger by the interval below.
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="interval-select" className="text-xs font-bold">
                  Interval between videos
                </Label>
                <Select
                  items={INTERVAL_LABELS}
                  value={String(intervalMinutes)}
                  onValueChange={(val) => {
                    if (val !== null) {
                      const next = Number(val);
                      setIntervalMinutes(next);
                      if (scheduleMode === "scheduled") {
                        setLastScheduledInterval(next);
                      }
                      setCadenceDays(null);
                      setActivePresetId(null);
                    }
                  }}
                >
                  <SelectTrigger
                    id="interval-select"
                    className="bg-secondary-background text-foreground text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Same time</SelectItem>
                    <SelectItem value="5">Every 5 minutes</SelectItem>
                    <SelectItem value="10">Every 10 minutes</SelectItem>
                    <SelectItem value="15">Every 15 minutes</SelectItem>
                    <SelectItem value="30">Every 30 minutes</SelectItem>
                    <SelectItem value="60">Every 1 hour</SelectItem>
                    <SelectItem value="360">Every 6 hours</SelectItem>
                    <SelectItem value="720">Every 12 hours</SelectItem>
                    <SelectItem value="1440">Every 1 day (24h)</SelectItem>
                    <SelectItem value="2880">Every 2 days (48h)</SelectItem>
                    <SelectItem value="10080">Every 7 days (Weekly)</SelectItem>
                  </SelectContent>
                </Select>
                {cadenceDays && scheduleMode === "scheduled" && (
                  <p className="text-[11px] font-medium text-muted-foreground">
                    Cadence active: Wednesdays &amp; Saturdays (pick an interval above to switch back).
                  </p>
                )}
              </div>

              {slotCollisions.length > 0 && (
                <div
                  role="status"
                  className="pill-warning space-y-2 rounded-base p-2.5 text-xs font-bold"
                >
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {slotCollisions.length} slot{" "}
                      {slotCollisions.length === 1 ? "conflict" : "conflicts"} within 60m of
                      existing scheduled posts.
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="neutral"
                    onClick={shiftToOpenSlot}
                    className="w-full cursor-pointer font-bold"
                  >
                    Shift to next open slot
                  </Button>
                </div>
              )}

              {computedSchedule.length > 0 && (
              <ol className="space-y-2 border-t-2 border-border pt-3">
                {computedSchedule.map(({ video, scheduledAtUtc, hasCustomSchedule }, idx) => (
                  <li key={video.id} className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-bold text-foreground">
                      {idx + 1}. {video.sourceProjectSlug ?? video.originalName}
                    </span>
                    <span className="tabular-num font-mono shrink-0 font-bold text-foreground">
                      {!hasCustomSchedule && scheduleMode === "now" && idx === 0
                        ? "Now"
                        : utcToJakartaLocalInput(scheduledAtUtc).replace("T", " ")}
                      {hasCustomSchedule ? " *" : ""}
                    </span>
                  </li>
                ))}
              </ol>
              )}
            </div>
            </Section>
          </div>
        </aside>

        {/* Right Editorial Workspace */}
        <section className="space-y-6 min-w-0">
          {computedSchedule.length === 0 ? (
            <div className="neo-card flex flex-col items-center justify-center gap-3 p-12 text-center">
              <CheckCircle2 className="size-8 text-foreground" aria-hidden="true" />
              <h2 className="text-lg font-bold text-foreground">
                {readyEntries.length === 0 && ineligibleEntries.length > 0 && completedEntries.length === 0
                  ? "No videos eligible for the selected channel"
                  : readyEntries.length === 0 && completedEntries.length > 0
                    ? "All videos are already published on the selected channels"
                    : "No videos selected"}
              </h2>
              <p className="max-w-[48ch] text-xs text-muted-foreground">
                {readyEntries.length === 0 && ineligibleEntries.length > 0 && completedEntries.length === 0
                  ? "Instagram and TikTok are disabled for long-form videos (> 3m). Check YouTube or Facebook on the left to schedule long-form videos."
                  : readyEntries.length === 0 && completedEntries.length > 0
                    ? "Check another target channel on the left (such as Facebook or Instagram), expand Already published to review history, or import new videos from Library."
                    : "Select at least one video in Ready to upload on the left to edit metadata and schedule."}
              </p>
              <div className="pt-1">
                <Button size="sm" nativeButton={false} render={<Link href="/library" />}>
                  Open library
                </Button>
              </div>
            </div>
          ) : (
            computedSchedule.map(
              (
                {
                  video,
                  eligiblePlatforms,
                  pendingPlatforms,
                  excludedPlatforms,
                  skippedPlatforms,
                  deniedPlatforms,
                  scheduledAtUtc,
                  hasCustomSchedule,
                  customWib,
                },
                idx
              ) => {
              const d = drafts[video.id];
              const isLongForm = isLongFormDuration(video.durationMs);
              const isLandscape =
                video.width != null && video.height != null && video.width > video.height;
              const thumbVariants: ThumbnailVariantOption[] = (
                video.kit?.thumbnailVariants ?? []
              ).filter((t): t is ThumbnailVariantOption => Boolean(t.path && t.path.trim()));
              const findPairedThumb = (titleIdx: number) =>
                titleIdx >= 0
                  ? (thumbVariants.find((tv) => tv.titleIndex === titleIdx) ??
                      thumbVariants[titleIdx])?.path
                  : undefined;
              const thumbPath = isLandscape
                ? d.youtubeThumbnailPath || video.thumbnail16x9Path || video.thumbnail9x16Path
                : video.thumbnail9x16Path || d.youtubeThumbnailPath || video.thumbnail16x9Path;
              const isLandscapeThumb =
                isLandscape || (!video.thumbnail9x16Path && Boolean(thumbPath));
              const hasConnectedTikTok = accounts.some((a) => a.platform === "TIKTOK");
              const issues = pendingPlatforms.flatMap((platform) => {
                const { title, caption } = resolvePlatformDraftCopy(d, video.kit, platform);
                return validateForPlatform({
                  platform,
                  durationMs: video.durationMs,
                  width: video.width,
                  height: video.height,
                  title,
                  caption,
                  attributionText: d.attributionText,
                  scheduledAt: scheduledAtUtc,
                  platformOptions:
                    platform === "FACEBOOK"
                      ? { postMode: d.facebookPostMode }
                      : platform === "TIKTOK"
                        ? { mode: hasConnectedTikTok ? d.tiktokPublishMode : "ASSISTED" }
                        : {},
                }).map((issue) => ({ ...issue, platform }));
              });

              const blockingErrors = issues.filter((i) => i.level === "error");
              const warnings = issues.filter((i) => i.level === "warning");

              return (
                <article key={video.id} className="neo-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-border bg-background px-5 py-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      {thumbPath && (
                        <div
                          className={
                            isLandscapeThumb
                              ? "media-frame h-12 w-20 shrink-0 rounded-base border-2 border-border"
                              : "media-frame h-14 w-9 shrink-0 rounded-base border-2 border-border"
                          }
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/media/stream/${thumbPath}`}
                            alt=""
                            loading={idx === 0 ? "eager" : "lazy"}
                            fetchPriority={idx === 0 ? "high" : undefined}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <h2 className="text-base font-bold text-foreground truncate">
                          Slot {idx + 1}: {video.sourceProjectSlug ?? video.originalName}
                        </h2>
                        <div className="tabular-num flex flex-wrap items-center gap-2.5 text-xs font-medium text-muted-foreground">
                          {customWib !== null ? (
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <Input
                                type="datetime-local"
                                aria-label={`Custom WIB schedule for ${video.sourceProjectSlug ?? video.originalName}`}
                                value={customWib}
                                onChange={(e) => setVideoCustomSchedule(video.id, e.target.value)}
                                className="h-7 w-auto px-2 text-xs font-mono"
                              />
                              <button
                                type="button"
                                onClick={() => setVideoCustomSchedule(video.id, null)}
                                title="Reset to batch cadence time"
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-base border border-border bg-secondary-background px-2 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground"
                              >
                                <RotateCcw className="size-3" aria-hidden="true" />
                                <span>Reset</span>
                              </button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <span>
                                {scheduleMode === "now" && idx === 0
                                  ? "Publish now (immediate)"
                                  : `${utcToJakartaLocalInput(scheduledAtUtc).replace("T", " ")} WIB`}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setVideoCustomSchedule(
                                    video.id,
                                    utcToJakartaLocalInput(scheduledAtUtc)
                                  )
                                }
                                title="Set a separate WIB publish time for this video"
                                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-base border border-border bg-secondary-background px-1.5 text-[11px] font-bold text-foreground hover:bg-main hover:text-main-foreground"
                              >
                                <Clock className="size-3" aria-hidden="true" />
                                <span>Custom time</span>
                              </button>
                            </span>
                          )}
                          <span>Duration {formatDurationMs(video.durationMs)}</span>
                          {isLongForm && (
                            <span className="pill-neutral rounded-base px-2 py-0.5 text-[11px] font-bold">
                              Long-form
                            </span>
                          )}
                          {hasCustomSchedule && (
                            <span className="pill-info rounded-base px-2 py-0.5 text-[11px] font-bold">
                              Custom slot
                            </span>
                          )}
                          {(collisionsByVideoId.get(video.id)?.length ?? 0) > 0 && (
                            <span
                              title={collisionsByVideoId
                                .get(video.id)!
                                .map(
                                  (c) =>
                                    `${c.platform}: overlaps "${c.existingTitle}" (${utcToJakartaLocalInput(new Date(c.existingUtcIso)).replace("T", " ")} WIB)`
                                )
                                .join(" | ")}
                              className="pill-warning rounded-base px-2 py-0.5 text-[11px] font-bold"
                            >
                              Slot conflict (
                              {Array.from(
                                new Set(
                                  collisionsByVideoId
                                    .get(video.id)!
                                    .map((c) => PLATFORM_SHORT_LABEL[c.platform] ?? c.platform)
                                )
                              ).join(", ")}
                              )
                            </span>
                          )}
                        </div>

                        {/* Per-Video Channel Toggle Strip */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                          <span className="font-bold text-muted-foreground">Channels:</span>
                          {ALL_PLATFORMS.filter(
                            (p) =>
                              eligiblePlatforms.includes(p) ||
                              deniedPlatforms.includes(p) ||
                              skippedPlatforms.includes(p)
                          ).map((p) => {
                            const short = PLATFORM_SHORT_LABEL[p] ?? p;
                            if (deniedPlatforms.includes(p)) {
                              return (
                                <span
                                  key={p}
                                  title={`${p} is disabled for long-form videos (> 3m)`}
                                  className="pill-neutral rounded-base px-2 py-0.5 font-bold opacity-60 line-through"
                                >
                                  {short} (&gt;3m)
                                </span>
                              );
                            }
                            if (skippedPlatforms.includes(p)) {
                              return (
                                <span
                                  key={p}
                                  title={`Already queued or published on ${p}`}
                                  className="pill-info rounded-base px-2 py-0.5 font-bold opacity-80"
                                >
                                  {short} (done)
                                </span>
                              );
                            }
                            const isActive = pendingPlatforms.includes(p);
                            return (
                              <button
                                key={p}
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => toggleVideoPlatform(video.id, p)}
                                title={
                                  isActive
                                    ? `Click to skip ${p} for this video only`
                                    : `Click to include ${p} for this video`
                                }
                                className={
                                  isActive
                                    ? "inline-flex cursor-pointer items-center gap-1 rounded-base border-2 border-border bg-main px-2 py-0.5 font-bold text-main-foreground"
                                    : "inline-flex cursor-pointer items-center gap-1 rounded-base border border-border bg-secondary-background px-2 py-0.5 font-bold text-muted-foreground line-through hover:text-foreground"
                                }
                              >
                                {isActive && <Check className="size-3" aria-hidden="true" />}
                                <span>{short}</span>
                              </button>
                            );
                          })}
                          {pendingPlatforms.length === 0 && excludedPlatforms.length > 0 && (
                            <span className="pill-warning rounded-base px-2 py-0.5 font-bold">
                              Skipped on all channels
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                  {pendingPlatforms.length === 0 ? (
                    <span className="pill-neutral inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold">
                      Skipped (0 jobs)
                    </span>
                  ) : blockingErrors.length === 0 ? (
                    <span className="pill-success inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold">
                      <Check className="size-3.5" aria-hidden="true" />
                      Ready to queue
                    </span>
                  ) : (
                    <span className="pill-error inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold">
                      <AlertTriangle className="size-3.5" aria-hidden="true" />
                      {blockingErrors.length} blocking issue
                    </span>
                  )}
                </div>

                <div className="p-5 space-y-5">
                  {(() => {
                    const preferredTab = (
                      pendingPlatforms[0] ??
                      selectedPlatforms[0] ??
                      "YOUTUBE"
                    ).toLowerCase();
                    const savedTab = activeTabByVideo[video.id];
                    const allowedTabs = new Set([
                      ...pendingPlatforms.map((p) => p.toLowerCase()),
                      "options",
                    ]);
                    const currentTab =
                      savedTab && allowedTabs.has(savedTab) ? savedTab : preferredTab;
                    return (
                  <Tabs
                    value={currentTab}
                    onValueChange={(val) =>
                      setActiveTabByVideo((prev) => ({ ...prev, [video.id]: val }))
                    }
                    className="w-full"
                  >
                    <TabsList className="flex flex-wrap h-auto">
                      <TabsTrigger
                        value="youtube"
                        className={
                          pendingPlatforms.includes("YOUTUBE")
                            ? "text-xs cursor-pointer max-sm:min-h-9"
                            : "text-xs opacity-55 cursor-pointer max-sm:min-h-9"
                        }
                      >
                        {isLongForm ? "YouTube Video" : "YouTube Shorts"}
                      </TabsTrigger>
                      <TabsTrigger
                        value="facebook"
                        className={
                          pendingPlatforms.includes("FACEBOOK")
                            ? "text-xs cursor-pointer max-sm:min-h-9"
                            : "text-xs opacity-55 cursor-pointer max-sm:min-h-9"
                        }
                      >
                        Facebook
                      </TabsTrigger>
                      <TabsTrigger
                        value="instagram"
                        disabled={isLongForm}
                        title={
                          isLongForm
                            ? "Instagram is disabled for long-form videos (> 3m)"
                            : undefined
                        }
                        className={
                          isLongForm
                            ? "text-xs opacity-45 cursor-not-allowed max-sm:min-h-9"
                            : pendingPlatforms.includes("INSTAGRAM")
                              ? "text-xs cursor-pointer max-sm:min-h-9"
                              : "text-xs opacity-55 cursor-pointer max-sm:min-h-9"
                        }
                      >
                        Instagram
                      </TabsTrigger>
                      <TabsTrigger
                        value="tiktok"
                        disabled={isLongForm}
                        title={
                          isLongForm
                            ? "TikTok is disabled for long-form videos (> 3m)"
                            : undefined
                        }
                        className={
                          isLongForm
                            ? "text-xs opacity-45 cursor-not-allowed max-sm:min-h-9"
                            : pendingPlatforms.includes("TIKTOK")
                              ? "text-xs cursor-pointer max-sm:min-h-9"
                              : "text-xs opacity-55 cursor-pointer max-sm:min-h-9"
                        }
                      >
                        TikTok
                      </TabsTrigger>
                      <TabsTrigger value="options" className="text-xs cursor-pointer max-sm:min-h-9">
                        Options &amp; credits
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="youtube" className="space-y-4 pt-3">
                      <div className="grid gap-4 xl:grid-cols-2">
                        {video.kit && video.kit.titleVariants.length > 0 && (
                          <div className="min-w-0 space-y-1.5">
                            <Label htmlFor={`yt-variant-${video.id}`} className="text-xs font-bold">
                              YouTube title variant (from metadata.md)
                            </Label>
                            <Select
                              value={
                                video.kit.titleVariants.find((v) => v === d.youtubeTitle.trim()) ??
                                ""
                              }
                              onValueChange={(val) => {
                                if (!val) return;
                                const idx = video.kit?.titleVariants.indexOf(val) ?? -1;
                                const pairedThumb = findPairedThumb(idx);
                                updateDraft(video.id, {
                                  youtubeTitle: val,
                                  ...(pairedThumb ? { youtubeThumbnailPath: pairedThumb } : {}),
                                });
                              }}
                            >
                              <SelectTrigger
                                id={`yt-variant-${video.id}`}
                                className="bg-secondary-background text-foreground text-xs"
                              >
                                <SelectValue placeholder="Choose YouTube title variant" />
                              </SelectTrigger>
                              <SelectContent>
                                {video.kit.titleVariants.map((variant, i) => (
                                  <SelectItem key={i} value={variant}>
                                    Variant {i + 1}: {variant}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-baseline justify-between">
                            <Label htmlFor={`yt-title-${video.id}`} className="text-xs font-bold">
                              YouTube title
                            </Label>
                            <span
                              className={
                                d.youtubeTitle.length > 100
                                  ? "tabular-num font-mono text-xs font-bold text-destructive"
                                  : "tabular-num font-mono text-xs text-muted-foreground"
                              }
                            >
                              {d.youtubeTitle.length} / 100
                            </span>
                          </div>
                          <Input
                            id={`yt-title-${video.id}`}
                            value={d.youtubeTitle}
                            aria-invalid={d.youtubeTitle.length > 100}
                            onChange={(e) =>
                              updateDraft(video.id, { youtubeTitle: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      {thumbVariants.length > 1 && (
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold">
                            YouTube thumbnail to upload (Bet A / B / C)
                          </Label>
                          <ThumbnailVariantPicker
                            variants={thumbVariants}
                            selectedPath={d.youtubeThumbnailPath}
                            onSelect={(nextPath) =>
                              updateDraft(video.id, {
                                youtubeThumbnailPath: nextPath,
                                youtubeUploadThumbnail: true,
                              })
                            }
                          />
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between">
                          <Label htmlFor={`yt-desc-${video.id}`} className="text-xs font-bold">
                            {isLongForm ? "YouTube video description" : "YouTube Shorts description"}
                          </Label>
                          <span
                            className={
                              d.youtubeCaption.length > 5000
                                ? "tabular-num font-mono text-xs font-bold text-destructive"
                                : "tabular-num font-mono text-xs text-muted-foreground"
                            }
                          >
                            {d.youtubeCaption.length} / 5000
                          </span>
                        </div>
                        <Textarea
                          id={`yt-desc-${video.id}`}
                          rows={4}
                          value={d.youtubeCaption}
                          aria-invalid={d.youtubeCaption.length > 5000}
                          onChange={(e) =>
                            updateDraft(video.id, { youtubeCaption: e.target.value })
                          }
                        />
                      </div>
                      <div className="grid gap-4 xl:grid-cols-2">
                        <div className="min-w-0 space-y-1.5">
                          <Label htmlFor={`yt-tags-${video.id}`} className="text-xs font-bold">
                            YouTube Studio tags (comma-separated)
                          </Label>
                          <Input
                            id={`yt-tags-${video.id}`}
                            value={d.youtubeTags}
                            onChange={(e) =>
                              updateDraft(video.id, { youtubeTags: e.target.value })
                            }
                          />
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <Label htmlFor={`yt-playlist-${video.id}`} className="text-xs font-bold">
                            YouTube playlist ID or URL (optional)
                          </Label>
                          <Input
                            id={`yt-playlist-${video.id}`}
                            placeholder="PL... or https://youtube.com/playlist?list=..."
                            value={d.youtubePlaylistId}
                            onChange={(e) =>
                              updateDraft(video.id, { youtubePlaylistId: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    </TabsContent>

                    <TabsContent value="facebook" className="space-y-4 pt-3">
                      <div className="grid gap-4 xl:grid-cols-2">
                        {video.kit && video.kit.titleVariants.length > 0 && (
                          <div className="min-w-0 space-y-1.5">
                            <Label htmlFor={`fb-variant-${video.id}`} className="text-xs font-bold">
                              Facebook title variant (from metadata.md)
                            </Label>
                            <Select
                              value={
                                video.kit.titleVariants.find((v) => v === d.facebookTitle.trim()) ??
                                ""
                              }
                              onValueChange={(val) => {
                                if (!val) return;
                                const idx = video.kit?.titleVariants.indexOf(val) ?? -1;
                                const pairedThumb = findPairedThumb(idx);
                                updateDraft(video.id, {
                                  facebookTitle: val,
                                  ...(pairedThumb ? { facebookThumbnailPath: pairedThumb } : {}),
                                });
                              }}
                            >
                              <SelectTrigger
                                id={`fb-variant-${video.id}`}
                                className="bg-secondary-background text-foreground text-xs"
                              >
                                <SelectValue placeholder="Choose Facebook title variant" />
                              </SelectTrigger>
                              <SelectContent>
                                {video.kit.titleVariants.map((variant, i) => (
                                  <SelectItem key={i} value={variant}>
                                    Variant {i + 1}: {variant}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-baseline justify-between">
                            <Label htmlFor={`fb-title-${video.id}`} className="text-xs font-bold">
                              Facebook title
                            </Label>
                            <span
                              className={
                                d.facebookTitle.length > 255
                                  ? "tabular-num font-mono text-xs font-bold text-destructive"
                                  : "tabular-num font-mono text-xs text-muted-foreground"
                              }
                            >
                              {d.facebookTitle.length} / 255
                            </span>
                          </div>
                          <Input
                            id={`fb-title-${video.id}`}
                            value={d.facebookTitle}
                            aria-invalid={d.facebookTitle.length > 255}
                            onChange={(e) =>
                              updateDraft(video.id, { facebookTitle: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor={`fb-mode-${video.id}`} className="text-xs font-bold">
                          Facebook upload mode
                        </Label>
                        <Select
                          items={FB_MODE_LABELS}
                          value={d.facebookPostMode}
                          onValueChange={(val) => {
                            if (val === "REELS" || val === "VIDEO") {
                              updateDraft(video.id, { facebookPostMode: val });
                            }
                          }}
                        >
                          <SelectTrigger
                            id={`fb-mode-${video.id}`}
                            className="bg-secondary-background text-foreground text-xs"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="REELS">
                              Facebook Reels API (strict 3 to 90s)
                            </SelectItem>
                            <SelectItem value="VIDEO">
                              Page Video Fallback (&gt; 90s supported)
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {thumbVariants.length > 1 && d.facebookPostMode === "VIDEO" && (
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold">
                            Page Video cover thumbnail (Bet A / B / C)
                          </Label>
                          <ThumbnailVariantPicker
                            variants={thumbVariants}
                            selectedPath={d.facebookThumbnailPath}
                            onSelect={(nextPath) =>
                              updateDraft(video.id, { facebookThumbnailPath: nextPath })
                            }
                          />
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between">
                          <Label htmlFor={`fb-cap-${video.id}`} className="text-xs font-bold">
                            Facebook caption
                          </Label>
                          <span
                            className={
                              d.facebookCaption.length > 2200
                                ? "tabular-num font-mono text-xs font-bold text-destructive"
                                : "tabular-num font-mono text-xs text-muted-foreground"
                            }
                          >
                            {d.facebookCaption.length} / 2200
                          </span>
                        </div>
                        <Textarea
                          id={`fb-cap-${video.id}`}
                          rows={4}
                          value={d.facebookCaption}
                          aria-invalid={d.facebookCaption.length > 2200}
                          onChange={(e) =>
                            updateDraft(video.id, { facebookCaption: e.target.value })
                          }
                        />
                      </div>

                      <div className="space-y-2 rounded-base border-2 border-border bg-background px-3 py-2.5 text-xs">
                        <label className="flex cursor-pointer items-start gap-2.5">
                          <Checkbox
                            checked={d.autoPostFbStory}
                            onCheckedChange={(checked) =>
                              updateDraft(video.id, { autoPostFbStory: Boolean(checked) })
                            }
                            className="mt-0.5"
                          />
                          <span className="space-y-0.5">
                            <strong className="block font-bold text-foreground">
                              Auto-post 30s teaser to Facebook Story (+5m after live)
                            </strong>
                            <span className="block text-muted-foreground">
                              Publishes a 30s vertical 9:16 teaser to your Facebook Page 5 minutes
                              after this post goes live (auto-trimmed with fade-out; landscape
                              videos get a blurred 9:16 background).
                            </span>
                          </span>
                        </label>
                        {d.autoPostFbStory &&
                          video.durationMs != null &&
                          video.durationMs > 30_000 && (
                            <div className="flex flex-wrap items-center gap-2 pl-6 pt-1">
                              <Label
                                htmlFor={`fb-story-offset-${video.id}`}
                                className="text-[11px] font-bold text-foreground"
                              >
                                Start offset (sec)
                              </Label>
                              <Input
                                id={`fb-story-offset-${video.id}`}
                                type="number"
                                min={0}
                                max={Math.max(0, Math.floor(video.durationMs / 1000) - 5)}
                                value={d.fbStoryStartOffsetSec}
                                onChange={(e) =>
                                  updateDraft(video.id, { fbStoryStartOffsetSec: e.target.value })
                                }
                                className="h-7 w-24 text-xs"
                              />
                              <span className="text-[11px] text-muted-foreground">
                                Skip intro seconds before cutting the 30s teaser.
                              </span>
                            </div>
                          )}
                      </div>
                    </TabsContent>

                    <TabsContent value="instagram" className="space-y-4 pt-3">
                      {video.kit && video.kit.titleVariants.length > 0 && (
                        <div className="space-y-1.5">
                          <Label htmlFor={`ig-variant-${video.id}`} className="text-xs font-bold">
                            Prepend title variant as line 1 (optional)
                          </Label>
                          <Select
                            value={
                              video.kit.titleVariants.find((v) =>
                                d.instagramCaption.trim().startsWith(v.trim())
                              ) ?? ""
                            }
                            onValueChange={(val) => {
                              if (val && video.kit) {
                                updateDraft(video.id, {
                                  instagramCaption: applyVariantToInstagramCaption(
                                    d.instagramCaption,
                                    val,
                                    video.kit.titleVariants
                                  ),
                                });
                              }
                            }}
                          >
                            <SelectTrigger
                              id={`ig-variant-${video.id}`}
                              className="bg-secondary-background text-foreground text-xs"
                            >
                              <SelectValue placeholder="Keep caption hook as-is, or pick a variant for line 1" />
                            </SelectTrigger>
                            <SelectContent>
                              {video.kit.titleVariants.map((variant, i) => (
                                <SelectItem key={i} value={variant}>
                                  Variant {i + 1}: {variant}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between">
                          <Label htmlFor={`ig-cap-${video.id}`} className="text-xs font-bold">
                            Instagram Reels caption
                          </Label>
                          <span
                            className={
                              d.instagramCaption.length > 2200
                                ? "tabular-num font-mono text-xs font-bold text-destructive"
                                : "tabular-num font-mono text-xs text-muted-foreground"
                            }
                          >
                            {d.instagramCaption.length} / 2200
                          </span>
                        </div>
                        <Textarea
                          id={`ig-cap-${video.id}`}
                          rows={4}
                          value={d.instagramCaption}
                          aria-invalid={d.instagramCaption.length > 2200}
                          onChange={(e) =>
                            updateDraft(video.id, { instagramCaption: e.target.value })
                          }
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Instagram Reels has no separate API title field; line 1 of this caption acts as the hook.
                        </p>
                      </div>
                    </TabsContent>

                    <TabsContent value="tiktok" className="space-y-4 pt-3">
                      <div className="grid gap-4 xl:grid-cols-2">
                        {video.kit && video.kit.titleVariants.length > 0 && (
                          <div className="min-w-0 space-y-1.5">
                            <Label htmlFor={`tt-variant-${video.id}`} className="text-xs font-bold">
                              Prepend title variant as line 1 (optional)
                            </Label>
                            <Select
                              value={
                                video.kit.titleVariants.find((v) =>
                                  d.tiktokCaption.trim().startsWith(v.trim())
                                ) ?? ""
                              }
                              onValueChange={(val) => {
                                if (val && video.kit) {
                                  updateDraft(video.id, {
                                    tiktokCaption: applyVariantToInstagramCaption(
                                      d.tiktokCaption,
                                      val,
                                      video.kit.titleVariants
                                    ),
                                  });
                                }
                              }}
                            >
                              <SelectTrigger
                                id={`tt-variant-${video.id}`}
                                className="bg-secondary-background text-foreground text-xs"
                              >
                                <SelectValue placeholder="Keep search-led caption as-is, or pick a variant for line 1" />
                              </SelectTrigger>
                              <SelectContent>
                                {video.kit.titleVariants.map((variant, i) => (
                                  <SelectItem key={i} value={variant}>
                                    Variant {i + 1}: {variant}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="min-w-0 space-y-1.5">
                          <Label htmlFor={`tt-mode-${video.id}`} className="text-xs font-bold">
                            TikTok upload mode
                          </Label>
                          <Select
                            items={TT_MODE_LABELS}
                            value={d.tiktokPublishMode}
                            onValueChange={(val) => {
                              if (val === "DIRECT_POST" || val === "INBOX_DRAFT") {
                                updateDraft(video.id, { tiktokPublishMode: val });
                              }
                            }}
                          >
                            <SelectTrigger
                              id={`tt-mode-${video.id}`}
                              className="bg-secondary-background text-foreground text-xs"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="DIRECT_POST">
                                Direct Post (video.publish: posts with caption)
                              </SelectItem>
                              <SelectItem value="INBOX_DRAFT">
                                Inbox Drafts (video.upload: finish in TikTok app)
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between">
                          <Label htmlFor={`tt-cap-${video.id}`} className="text-xs font-bold">
                            TikTok caption
                          </Label>
                          <span
                            className={
                              d.tiktokCaption.length > 2200
                                ? "tabular-num font-mono text-xs font-bold text-destructive"
                                : "tabular-num font-mono text-xs text-muted-foreground"
                            }
                          >
                            {d.tiktokCaption.length} / 2200
                          </span>
                        </div>
                        <Textarea
                          id={`tt-cap-${video.id}`}
                          rows={4}
                          value={d.tiktokCaption}
                          aria-invalid={d.tiktokCaption.length > 2200}
                          onChange={(e) =>
                            updateDraft(video.id, { tiktokCaption: e.target.value })
                          }
                        />
                        <p className="text-[11px] text-muted-foreground">
                          {d.tiktokPublishMode === "DIRECT_POST"
                            ? "Lead with your primary search keyword in the first ~100 to 150 chars. Published directly via TikTok Direct Post with this caption."
                            : "Lead with your primary search keyword in the first ~100 to 150 chars. Uploaded to TikTok Inbox Drafts when OAuth is connected (paste caption in TikTok app), or ready for 1-click copy in Assisted Mode."}
                        </p>
                      </div>
                    </TabsContent>

                    <TabsContent value="options" className="space-y-4 pt-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label htmlFor={`pinned-${video.id}`} className="text-xs font-bold">
                            {isLongForm
                              ? "First comment (YouTube, Facebook)"
                              : "First comment (YouTube, Facebook, Instagram)"}
                          </Label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-foreground">
                            <Checkbox
                              checked={d.autoPostComment && Boolean(d.pinnedComment.trim())}
                              disabled={!d.pinnedComment.trim()}
                              onCheckedChange={(v) =>
                                updateDraft(video.id, { autoPostComment: Boolean(v) })
                              }
                            />
                            <span>Auto-post after publish</span>
                          </label>
                        </div>
                        <Textarea
                          id={`pinned-${video.id}`}
                          rows={2}
                          placeholder="Optional first comment posted automatically once the video goes live"
                          value={d.pinnedComment}
                          onChange={(e) => {
                            const nextText = e.target.value;
                            updateDraft(video.id, {
                              pinnedComment: nextText,
                              ...(nextText.trim() && !d.pinnedComment.trim()
                                ? { autoPostComment: true }
                                : {}),
                            });
                          }}
                        />
                      </div>

                      <div className="border-t-2 border-border pt-3">
                        <div className="space-y-1.5">
                          <Label htmlFor={`attr-${video.id}`} className="text-xs font-bold">
                            Required audio attribution (CC BY 3.0)
                          </Label>
                          <Input
                            id={`attr-${video.id}`}
                            value={d.attributionText}
                            placeholder="Leave blank if all audio is CC0 / synthesized"
                            onChange={(e) =>
                              updateDraft(video.id, { attributionText: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-5 border-t-2 border-border pt-3 text-xs">
                        <label className="flex cursor-pointer items-center gap-2 font-bold text-foreground">
                          <Checkbox
                            checked={d.youtubeUploadThumbnail}
                            disabled={!video.thumbnail16x9Path && !video.thumbnail9x16Path}
                            onCheckedChange={(v) =>
                              updateDraft(video.id, { youtubeUploadThumbnail: Boolean(v) })
                            }
                          />
                          <span>Upload custom YouTube thumbnail</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 font-bold text-foreground">
                          <Checkbox
                            checked={d.youtubeUploadCaptions}
                            disabled={!video.subtitlePath}
                            onCheckedChange={(v) =>
                              updateDraft(video.id, { youtubeUploadCaptions: Boolean(v) })
                            }
                          />
                          <span>Upload .srt captions to YouTube</span>
                        </label>
                      </div>
                    </TabsContent>
                  </Tabs>
                    );
                  })()}

                  {(blockingErrors.length > 0 || warnings.length > 0) && (
                    <div className="space-y-2 border-t-2 border-border pt-4 text-xs">
                      {blockingErrors.map((err, i) => (
                        <div
                          key={`e-${i}`}
                          className="pill-error flex items-start gap-2 rounded-base px-3 py-2 font-medium"
                        >
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            <strong>{err.platform}:</strong> {err.message}
                          </span>
                        </div>
                      ))}
                      {warnings.map((w, i) => (
                        <div
                          key={`w-${i}`}
                          className="pill-warning flex items-start gap-2 rounded-base px-3 py-2 font-medium"
                        >
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            <strong>{w.platform}:</strong> {w.message}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })
          )}
        </section>
      </div>

      {/* Sticky Mobile Action Bar */}
      <div className="fixed inset-x-3 bottom-3 z-30 xl:hidden">
        <div className="neo-card flex items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="tabular-num text-xs font-bold text-foreground">
            {activeEntries.length} {activeEntries.length === 1 ? "video" : "videos"} ({totalJobCount}{" "}
            {totalJobCount === 1 ? "job" : "jobs"})
          </div>
          <Button
            size="sm"
            onClick={handleSubmit}
            disabled={
              submitting ||
              totalJobCount === 0 ||
              totalBlockingErrorCount > 0 ||
              exceedsBatchLimit
            }
            className="cursor-pointer font-bold"
          >
            <Send className="size-3.5" aria-hidden="true" />
            <span>
              {submitting
                ? scheduleMode === "now"
                  ? "Queuing…"
                  : "Scheduling…"
                : scheduleMode === "now"
                  ? "Publish now"
                  : "Schedule all"}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
