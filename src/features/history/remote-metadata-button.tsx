"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, RefreshCw, RotateCcw } from "lucide-react";
import {
  ThumbnailVariantPicker,
  type ThumbnailVariantOption,
} from "@/components/thumbnail-variant-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MetadataDiffBlocks } from "./metadata-diff-blocks";
import {
  computeMetadataDiff,
  type KitMetadataDraft,
  type MetadataChangelogEntry,
} from "./metadata-sync";

export function RemoteMetadataButton({
  jobId,
  platform,
  initialTitle,
  initialCaption,
  initialTags = [],
  initialThumbnailPath = null,
  kitDraft = null,
  autoLoadKitDraft = false,
  hasLocalThumbnail = false,
  buttonLabel = "Edit",
  buttonVariant = "neutral",
  onUpdated,
}: {
  jobId: string;
  platform: "YOUTUBE" | "FACEBOOK";
  initialTitle: string | null;
  initialCaption: string;
  initialTags?: string[];
  initialThumbnailPath?: string | null;
  kitDraft?: KitMetadataDraft | null;
  autoLoadKitDraft?: boolean;
  hasLocalThumbnail?: boolean;
  buttonLabel?: string;
  buttonVariant?: "neutral" | "default";
  onUpdated?: (next: {
    title: string | null;
    caption: string;
    tags?: string[];
    thumbnailPath?: string;
    changelogEntry?: MetadataChangelogEntry;
  }) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(initialTitle ?? "");
  const [caption, setCaption] = useState(initialCaption);
  const [tagsText, setTagsText] = useState(initialTags.join(", "));
  const [reuploadThumbnail, setReuploadThumbnail] = useState(false);
  const [selectedThumbPath, setSelectedThumbPath] = useState(
    initialThumbnailPath || kitDraft?.thumbnailVariants?.[0]?.path || ""
  );
  const [saving, setSaving] = useState(false);

  const isYouTube = platform === "YOUTUBE";
  const maxTitleLen = isYouTube ? 100 : 255;
  const maxCaptionLen = isYouTube ? 5000 : 2200;
  const thumbVariants = useMemo<ThumbnailVariantOption[]>(
    () =>
      (kitDraft?.thumbnailVariants ?? []).filter(
        (t): t is ThumbnailVariantOption => Boolean(t.path && t.path.trim())
      ),
    [kitDraft]
  );

  function findPairedThumbForTitle(titleText: string): string | null {
    if (!kitDraft || thumbVariants.length === 0) return null;
    const idx = kitDraft.titleVariants.indexOf(titleText.trim());
    if (idx < 0) return null;
    return (thumbVariants.find((tv) => tv.titleIndex === idx) ?? thumbVariants[idx])?.path ?? null;
  }

  function resolveInitialThumb(nextTitle: string): string {
    if (
      initialThumbnailPath &&
      thumbVariants.some((tv) => tv.path === initialThumbnailPath)
    ) {
      return initialThumbnailPath;
    }
    return findPairedThumbForTitle(nextTitle) ?? thumbVariants[0]?.path ?? "";
  }

  const parsedTags = useMemo(
    () =>
      isYouTube
        ? tagsText
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
    [isYouTube, tagsText]
  );

  const kitDiff = useMemo(() => {
    if (!kitDraft) return null;
    return computeMetadataDiff(
      { title: initialTitle, caption: initialCaption, tags: initialTags },
      kitDraft,
      platform
    );
  }, [kitDraft, initialTitle, initialCaption, initialTags, platform]);

  const editorDiff = useMemo(
    () =>
      computeMetadataDiff(
        { title: initialTitle, caption: initialCaption, tags: initialTags },
        { title, caption, tags: parsedTags },
        platform
      ),
    [initialTitle, initialCaption, initialTags, title, caption, parsedTags, platform]
  );

  const effectiveSource: "manual" | "kit_sync" = useMemo(() => {
    if (!kitDraft) return "manual";
    const diffFromKit = computeMetadataDiff(
      { title, caption, tags: parsedTags },
      kitDraft,
      platform
    );
    return diffFromKit.hasChanges ? "manual" : "kit_sync";
  }, [kitDraft, title, caption, parsedTags, platform]);

  function loadKitDraft() {
    if (!kitDraft) return;
    const nextTitle = kitDiff ? kitDiff.title.after : kitDraft.title;
    setTitle(nextTitle);
    setCaption(kitDraft.caption);
    if (isYouTube) {
      setTagsText(kitDraft.tags.join(", "));
      const paired = findPairedThumbForTitle(nextTitle);
      if (paired) {
        setSelectedThumbPath(paired);
      }
    }
  }

  function resetToLive() {
    setTitle(initialTitle ?? "");
    setCaption(initialCaption);
    setTagsText(initialTags.join(", "));
  }

  function handleOpen() {
    const nextTitle =
      autoLoadKitDraft && kitDraft && kitDiff?.hasChanges
        ? kitDiff.title.after || kitDraft.title
        : (initialTitle ?? "");
    if (autoLoadKitDraft && kitDraft && kitDiff?.hasChanges) {
      setTitle(nextTitle);
      setCaption(kitDraft.caption);
      setTagsText(isYouTube ? kitDraft.tags.join(", ") : "");
    } else {
      setTitle(nextTitle);
      setCaption(initialCaption);
      setTagsText(initialTags.join(", "));
    }
    setReuploadThumbnail(false);
    setSelectedThumbPath(resolveInitialThumb(nextTitle));
    setOpen(true);
  }

  async function handleSave() {
    const cleanTitle = title.trim();
    const cleanCaption = caption.trim();
    if (isYouTube && !cleanTitle) {
      toast.error("YouTube title is required.");
      return;
    }
    if (cleanTitle.length > maxTitleLen) {
      toast.error(`Title exceeds ${maxTitleLen} characters.`);
      return;
    }
    if (!cleanCaption) {
      toast.error("Description/caption cannot be empty.");
      return;
    }
    if (cleanCaption.length > maxCaptionLen) {
      toast.error(`Description exceeds ${maxCaptionLen.toLocaleString("en-US")} characters.`);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/remote-metadata`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle || null,
          caption: cleanCaption,
          source: effectiveSource,
          ...(isYouTube
            ? {
                tags: parsedTags,
                reuploadThumbnail,
                ...(reuploadThumbnail && selectedThumbPath
                  ? { thumbnailPath: selectedThumbPath }
                  : {}),
              }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        thumbnailUploaded?: boolean;
        changelogEntry?: MetadataChangelogEntry;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to update live metadata.");
        return;
      }
      toast.success(data.message ?? "Live metadata updated.");
      onUpdated?.({
        title: cleanTitle || null,
        caption: cleanCaption,
        ...(isYouTube ? { tags: parsedTags } : {}),
        ...(isYouTube && data.thumbnailUploaded && selectedThumbPath
          ? { thumbnailPath: selectedThumbPath }
          : {}),
        changelogEntry: data.changelogEntry,
      });
      setOpen(false);
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while updating live metadata.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant={saving ? "default" : buttonVariant}
        disabled={saving}
        onClick={handleOpen}
        className="cursor-pointer font-bold"
      >
        {saving ? (
          <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
        ) : buttonVariant === "default" ? (
          <RefreshCw className="size-3" aria-hidden="true" />
        ) : (
          <Pencil className="size-3" aria-hidden="true" />
        )}
        <span>{saving ? "Syncing…" : buttonLabel}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>
              Update live {isYouTube ? "YouTube" : "Facebook"} post
            </DialogTitle>
            <DialogDescription>
              Edit the title{isYouTube ? ", description, or tags" : " or description"} below.
              Changes update the live {isYouTube ? "YouTube" : "Facebook"} post and are saved to
              this post&apos;s revision history.
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-4 py-2">
            {kitDraft && (
              <div className="rounded-base border-2 border-border bg-background px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-bold text-foreground">
                    {kitDiff?.hasChanges
                      ? `Updated local kit ready (${kitDiff.changedFields.join(", ")})`
                      : "Live post matches your local kit"}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {effectiveSource === "kit_sync"
                      ? "Draft matches your local kit. Review the changes below before updating."
                      : "Load the latest kit.json or metadata.md draft, or edit manually."}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {kitDiff?.hasChanges && (
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      onClick={loadKitDraft}
                      className="cursor-pointer font-bold"
                    >
                      <RefreshCw className="size-3" aria-hidden="true" />
                      <span>Load kit draft</span>
                    </Button>
                  )}
                  {editorDiff.hasChanges && (
                    <Button
                      type="button"
                      size="xs"
                      variant="neutral"
                      onClick={resetToLive}
                      className="cursor-pointer font-bold"
                    >
                      <RotateCcw className="size-3" aria-hidden="true" />
                      <span>Reset to live</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-3">
              {kitDraft && kitDraft.titleVariants.length > 0 && (
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={`rm-variant-${jobId}`} className="text-xs font-bold">
                    {isYouTube ? "YouTube" : "Facebook"} title variant (from metadata.md)
                  </Label>
                  <Select
                    value={
                      kitDraft.titleVariants.find((v) => v === title.trim()) ?? ""
                    }
                    onValueChange={(val) => {
                      if (!val) return;
                      setTitle(val);
                      const paired = findPairedThumbForTitle(val);
                      if (paired) {
                        setSelectedThumbPath(paired);
                      }
                    }}
                  >
                    <SelectTrigger
                      id={`rm-variant-${jobId}`}
                      className="w-full min-w-0 bg-secondary-background text-foreground text-xs"
                    >
                      <SelectValue
                        placeholder={`Choose ${isYouTube ? "YouTube" : "Facebook"} title variant`}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {kitDraft.titleVariants.map((variant, i) => (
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
                  <Label htmlFor={`rm-title-${jobId}`} className="text-xs font-bold">
                    {isYouTube ? "YouTube title" : "Facebook title (optional)"}
                  </Label>
                  <span
                    className={
                      title.length > maxTitleLen
                        ? "tabular-num font-mono text-xs font-bold text-destructive"
                        : "tabular-num font-mono text-xs text-muted-foreground"
                    }
                  >
                    {title.length} / {maxTitleLen}
                  </span>
                </div>
                <Input
                  id={`rm-title-${jobId}`}
                  value={title}
                  aria-invalid={title.length > maxTitleLen}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <Label htmlFor={`rm-desc-${jobId}`} className="text-xs font-bold">
                    {isYouTube ? "YouTube description" : "Facebook description"}
                  </Label>
                  <span
                    className={
                      caption.length > maxCaptionLen
                        ? "tabular-num font-mono text-xs font-bold text-destructive"
                        : "tabular-num font-mono text-xs text-muted-foreground"
                    }
                  >
                    {caption.length} / {maxCaptionLen}
                  </span>
                </div>
                <Textarea
                  id={`rm-desc-${jobId}`}
                  rows={5}
                  value={caption}
                  aria-invalid={caption.length > maxCaptionLen}
                  onChange={(e) => setCaption(e.target.value)}
                />
              </div>

              {isYouTube && (
                <div className="space-y-1.5">
                  <Label htmlFor={`rm-tags-${jobId}`} className="text-xs font-bold">
                    YouTube Studio tags (comma-separated)
                  </Label>
                  <Input
                    id={`rm-tags-${jobId}`}
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                  />
                </div>
              )}

              {isYouTube && hasLocalThumbnail && (
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-base border-2 border-border bg-background px-3 py-2 text-xs font-bold text-foreground">
                    <Checkbox
                      checked={reuploadThumbnail}
                      onCheckedChange={(v) => setReuploadThumbnail(Boolean(v))}
                    />
                    <span>Re-upload custom thumbnail from local kit</span>
                  </label>

                  <ThumbnailVariantPicker
                    variants={thumbVariants}
                    selectedPath={selectedThumbPath}
                    active={reuploadThumbnail}
                    onSelect={(nextPath) => {
                      setSelectedThumbPath(nextPath);
                      setReuploadThumbnail(true);
                    }}
                  />
                </div>
              )}
            </div>

            {/* Live now vs New draft preview */}
            {editorDiff.hasChanges && (
              <div className="space-y-3 rounded-base border-2 border-border bg-background p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="font-heading text-xs font-bold text-foreground">
                    Changes preview
                  </span>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {editorDiff.changedFields.join(", ")}
                  </span>
                </div>

                <MetadataDiffBlocks
                  beforeLabel="Live now"
                  afterLabel="New draft"
                  title={editorDiff.title.changed ? editorDiff.title : null}
                  caption={editorDiff.caption.changed ? editorDiff.caption : null}
                  tags={editorDiff.tags.changed ? editorDiff.tags : null}
                />
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="neutral"
              onClick={() => setOpen(false)}
              className="cursor-pointer"
            >
              {saving ? "Run in background" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={
                saving ||
                !caption.trim() ||
                (isYouTube && !title.trim()) ||
                (!editorDiff.hasChanges && !reuploadThumbnail)
              }
              onClick={handleSave}
              className="cursor-pointer font-bold"
            >
              {saving
                ? "Updating…"
                : effectiveSource === "kit_sync"
                  ? "Sync to live post"
                  : "Update live post"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
