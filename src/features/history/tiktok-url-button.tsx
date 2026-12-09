"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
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

export function TikTokUrlButton({
  jobId,
  videoTitle,
  initialUrl = "",
  mode = "add",
}: {
  jobId: string;
  videoTitle: string;
  initialUrl?: string | null;
  mode?: "add" | "edit";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(initialUrl ?? "");
  const [saving, setSaving] = useState(false);

  function openDialog() {
    setUrl(initialUrl ?? "");
    setOpen(true);
  }

  async function handleSave() {
    const trimmed = url.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publishedUrl: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Please enter a valid TikTok post URL (https://...).");
        return;
      }
      toast.success(mode === "edit" ? "Updated TikTok post URL." : "Saved TikTok post URL.");
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("Network error while saving TikTok URL.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="neutral"
        onClick={openDialog}
        aria-label={mode === "edit" ? `Edit TikTok URL for ${videoTitle}` : `Add TikTok URL for ${videoTitle}`}
        title={mode === "edit" ? "Edit TikTok URL" : "Add TikTok URL"}
        className="cursor-pointer font-bold"
      >
        {mode === "edit" ? (
          <>
            <Pencil className="size-3" aria-hidden="true" />
            <span>Edit URL</span>
          </>
        ) : (
          <>
            <Link2 className="size-3" aria-hidden="true" />
            <span>Add URL</span>
          </>
        )}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {mode === "edit" ? "Edit published TikTok URL" : "Save published TikTok URL"}
            </DialogTitle>
            <DialogDescription>
              Paste the live TikTok link for <strong>{videoTitle}</strong> after posting from your
              TikTok app Inbox Drafts.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSave();
            }}
            className="space-y-4"
          >
            <div className="space-y-2 py-2">
              <Label htmlFor={`tt-url-${jobId}`} className="text-xs font-bold">
                TikTok video URL
              </Label>
              <Input
                id={`tt-url-${jobId}`}
                type="url"
                placeholder="https://www.tiktok.com/@username/video/..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="neutral"
                onClick={() => setOpen(false)}
                className="cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving || !url.trim()}
                className="cursor-pointer font-bold"
              >
                {saving ? "Saving…" : "Save link"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
