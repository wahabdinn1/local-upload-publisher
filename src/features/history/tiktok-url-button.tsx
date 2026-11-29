"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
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
}: {
  jobId: string;
  videoTitle: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);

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
      if (!res.ok) {
        toast.error("Please enter a valid TikTok post URL (https://...).");
        return;
      }
      toast.success("Saved TikTok post URL.");
      setOpen(false);
      setUrl("");
      router.refresh();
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
        onClick={() => setOpen(true)}
        className="cursor-pointer font-bold"
      >
        <Link2 className="size-3" aria-hidden="true" />
        <span>Add URL</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save published TikTok URL</DialogTitle>
            <DialogDescription>
              Paste the live TikTok link for <strong>{videoTitle}</strong> after posting from your
              TikTok app Inbox Drafts.
            </DialogDescription>
          </DialogHeader>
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
              type="button"
              disabled={saving || !url.trim()}
              onClick={handleSave}
              className="cursor-pointer font-bold"
            >
              {saving ? "Saving…" : "Save link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
