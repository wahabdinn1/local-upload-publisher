"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, FolderSync, Radio, Save } from "lucide-react";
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
import { formatJakartaDateTime } from "@/lib/time";

const FB_OVER_90S_LABELS: Record<string, string> = {
  FALLBACK_PAGE_VIDEO: "Auto-fallback to Page Video (/{page-id}/videos)",
  PROMPT: "Ask in Batch Compose",
  TRIM_TO_90S: "Prepare ≤ 90s trimmed derivative",
};

const YOUTUBE_CATEGORY_LABELS: Record<string, string> = {
  "27": "Education",
  "22": "People & Blogs",
  "24": "Entertainment",
  "28": "Science & Technology",
  "1": "Film & Animation",
  "26": "Howto & Style",
  "23": "Comedy",
  "25": "News & Politics",
  "10": "Music",
  "20": "Gaming",
};

export function SettingsClient({
  initialSettings,
  hubzProjectsRoot,
  mediaRoot,
}: {
  initialSettings: Record<string, string>;
  hubzProjectsRoot: string;
  mediaRoot: string;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [saving, setSaving] = useState(false);
  const [togglingTunnel, setTogglingTunnel] = useState(false);
  const [togglingWatcher, setTogglingWatcher] = useState(false);

  const tunnelEnabled = settings.enableInstagramTunnel === "true";
  const tunnelStatus = settings["worker.tunnelStatus"] ?? (tunnelEnabled ? "STARTING" : "OFF");
  const activeTunnelUrl = settings["worker.activeTunnelUrl"] ?? "";

  const autoImportEnabled = settings.enableAutoImportWatcher === "true";
  const autoImportLastScanAt = settings["worker.autoImportLastScanAt"] ?? "";
  const autoImportLastSlugs = settings["worker.autoImportLastImportedSlugs"] ?? "";

  // Auto-poll live tunnel URL while worker is starting cloudflared
  useEffect(() => {
    if (!tunnelEnabled || tunnelStatus === "ONLINE" || tunnelStatus === "CUSTOM_URL") {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { settings?: Record<string, string> };
        if (cancelled || !data.settings) return;
        setSettings((prev) => ({
          ...prev,
          "worker.tunnelStatus": data.settings?.["worker.tunnelStatus"] ?? prev["worker.tunnelStatus"],
          "worker.activeTunnelUrl": data.settings?.["worker.activeTunnelUrl"] ?? prev["worker.activeTunnelUrl"],
        }));
      } catch {
        // Ignore transient poll errors
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [tunnelEnabled, tunnelStatus]);

  async function handleToggleTunnel(nextChecked: boolean) {
    const nextVal = nextChecked ? "true" : "false";
    setTogglingTunnel(true);
    setSettings((prev) => ({
      ...prev,
      enableInstagramTunnel: nextVal,
      "worker.tunnelStatus": nextChecked ? "STARTING" : "OFF",
      ...(nextChecked ? {} : { "worker.activeTunnelUrl": "" }),
    }));
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enableInstagramTunnel: nextVal }),
      });
      if (!res.ok) {
        toast.error("Failed to update Instagram tunnel setting.");
        return;
      }
      toast.success(
        nextChecked
          ? "Cloudflare Quick Tunnel enabled. Local worker will bring it online within ~5 seconds."
          : "Cloudflare Quick Tunnel disabled. Instagram will use direct rupload."
      );
    } finally {
      setTogglingTunnel(false);
    }
  }

  async function handleToggleAutoImport(nextChecked: boolean) {
    const nextVal = nextChecked ? "true" : "false";
    setTogglingWatcher(true);
    setSettings((prev) => ({ ...prev, enableAutoImportWatcher: nextVal }));
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enableAutoImportWatcher: nextVal }),
      });
      if (!res.ok) {
        toast.error("Failed to update folder watcher setting.");
        return;
      }
      toast.success(
        nextChecked
          ? "Auto-Import Folder Watcher enabled. New rendered projects will import into Library automatically."
          : "Auto-Import Folder Watcher paused."
      );
    } finally {
      setTogglingWatcher(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultTimezone: settings.defaultTimezone,
          defaultYoutubeCategoryId: settings.defaultYoutubeCategoryId,
          defaultYoutubeLanguage: settings.defaultYoutubeLanguage,
          facebookOver90sDefaultBehavior: settings.facebookOver90sDefaultBehavior,
          enableInstagramTunnel: settings.enableInstagramTunnel,
          enableAutoImportWatcher: settings.enableAutoImportWatcher,
          publicMediaBaseUrl: settings.publicMediaBaseUrl,
        }),
      });
      if (!res.ok) {
        toast.error("Failed to save settings.");
        return;
      }
      const data = (await res.json()) as { settings?: Record<string, string> };
      if (data.settings) setSettings(data.settings);
      toast.success("Runtime settings saved.");
    } finally {
      setSaving(false);
    }
  }

  async function copyUrl(url: string) {
    await navigator.clipboard.writeText(url);
    toast.success("Tunnel URL copied to clipboard.");
  }

  const tunnelBadge =
    tunnelStatus === "ONLINE"
      ? { label: "Tunnel online", cls: "pill-success" }
      : tunnelStatus === "CUSTOM_URL"
        ? { label: "Custom URL active", cls: "pill-success" }
        : tunnelStatus === "STARTING"
          ? { label: "Starting tunnel…", cls: "pill-warning" }
          : tunnelStatus.startsWith("ERROR:")
            ? { label: "Tunnel error", cls: "pill-error" }
            : { label: "Off (direct rupload)", cls: "pill-neutral" };

  return (
    <div className="space-y-7">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
          Settings
        </h1>
        <p className="text-sm text-muted-foreground">
          Runtime preferences stored in SQLite (applied live by the worker without editing .env).
        </p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-start">
        <div className="min-w-0 space-y-6">
          {/* Instagram 1080p Full HD Tunnel */}
          <section className="neo-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border bg-background px-5 py-3.5">
              <h2 className="text-sm font-bold text-foreground">
                Instagram Full HD Tunnel
              </h2>
              <span
                className={`${tunnelBadge.cls} inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap`}
              >
                <Radio className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{tunnelBadge.label}</span>
              </span>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <label className="flex cursor-pointer items-start gap-2.5">
                <Checkbox
                  checked={tunnelEnabled}
                  disabled={togglingTunnel}
                  onCheckedChange={(v) => handleToggleTunnel(Boolean(v))}
                  className="mt-0.5"
                />
                <span className="space-y-0.5">
                  <strong className="block font-bold text-foreground">
                    Enable 1080×1920 Full HD mode via Cloudflare Quick Tunnel
                  </strong>
                  <span className="block text-muted-foreground">
                    Exposes only the HMAC-signed media port (127.0.0.1:3001), never this dashboard.
                    Meta pulls your original 1080p MP4 and custom 9:16 cover asynchronously without
                    rupload compression or 30s timeouts.
                  </span>
                </span>
              </label>

              {activeTunnelUrl && (
                <div className="flex items-center justify-between gap-2 border-t-2 border-border pt-3">
                  <code className="truncate font-mono text-[11px] font-bold text-foreground">
                    {activeTunnelUrl}
                  </code>
                  <Button
                    type="button"
                    size="xs"
                    variant="neutral"
                    onClick={() => copyUrl(activeTunnelUrl)}
                    className="shrink-0 cursor-pointer font-bold"
                  >
                    <Copy className="size-3" aria-hidden="true" />
                    <span>Copy URL</span>
                  </Button>
                </div>
              )}

              {tunnelStatus.startsWith("ERROR:") && (
                <p className="pill-error rounded-base px-3 py-2 font-bold">
                  {tunnelStatus}
                </p>
              )}
            </div>
          </section>

          {/* Auto-Import Folder Watcher */}
          <section className="neo-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border bg-background px-5 py-3.5">
              <h2 className="text-sm font-bold text-foreground">
                Auto-Import Folder Watcher
              </h2>
              <span
                className={`${autoImportEnabled ? "pill-success" : "pill-neutral"} inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap`}
              >
                <FolderSync className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{autoImportEnabled ? "Watching (60s)" : "Off"}</span>
              </span>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <label className="flex cursor-pointer items-start gap-2.5">
                <Checkbox
                  checked={autoImportEnabled}
                  disabled={togglingWatcher}
                  onCheckedChange={(v) => handleToggleAutoImport(Boolean(v))}
                  className="mt-0.5"
                />
                <span className="space-y-0.5">
                  <strong className="block font-bold text-foreground">
                    Automatically import new rendered projects into Library
                  </strong>
                  <span className="block text-muted-foreground">
                    Scans your configured Hubz project folders every 60 seconds and imports any
                    completed MP4 (stable for at least 15s) along with thumbnails, .srt subtitles,
                    and metadata.md.
                  </span>
                </span>
              </label>

              {autoImportLastScanAt && (
                <div className="space-y-1 border-t-2 border-border pt-3 text-muted-foreground">
                  <div className="tabular-num">
                    Last scan:{" "}
                    <span className="font-bold text-foreground">
                      {formatJakartaDateTime(autoImportLastScanAt)}
                    </span>
                  </div>
                  {autoImportLastSlugs && (
                    <div className="truncate">
                      Last imported:{" "}
                      <code className="font-mono text-foreground">{autoImportLastSlugs}</code>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Storage Paths */}
          <section className="neo-card overflow-hidden">
            <div className="border-b-2 border-border bg-background px-5 py-3.5">
              <h2 className="text-sm font-bold text-foreground">
                Storage &amp; source folders
              </h2>
            </div>
            <dl className="divide-y-2 divide-border text-xs">
              <div className="space-y-1 px-5 py-3.5">
                <dt className="font-bold text-muted-foreground">Hubz project roots</dt>
                <dd className="font-mono text-foreground break-all">{hubzProjectsRoot}</dd>
              </div>
              <div className="space-y-1 px-5 py-3.5">
                <dt className="font-bold text-muted-foreground">Media storage root</dt>
                <dd className="font-mono text-foreground break-all">{mediaRoot}</dd>
              </div>
            </dl>
          </section>
        </div>

        {/* Publishing Defaults */}
        <form onSubmit={handleSave} className="neo-card min-w-0 overflow-hidden">
          <div className="border-b-2 border-border bg-main px-5 py-3.5 text-main-foreground">
            <h2 className="text-sm font-bold text-main-foreground">Publishing defaults</h2>
          </div>
          <div className="p-5 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="settings-timezone" className="text-xs font-bold">
                  Default timezone
                </Label>
                <Input
                  id="settings-timezone"
                  value={settings.defaultTimezone}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultTimezone: e.target.value })
                  }
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="settings-yt-category" className="text-xs font-bold">
                  YouTube default category
                </Label>
                <Select
                  items={YOUTUBE_CATEGORY_LABELS}
                  value={settings.defaultYoutubeCategoryId}
                  onValueChange={(v) => {
                    if (v) {
                      setSettings({
                        ...settings,
                        defaultYoutubeCategoryId: v,
                      });
                    }
                  }}
                >
                  <SelectTrigger
                    id="settings-yt-category"
                    className="bg-secondary-background text-foreground text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(YOUTUBE_CATEGORY_LABELS).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settings-fb-over90" className="text-xs font-bold">
                Default Facebook behavior for videos &gt; 90 seconds
              </Label>
              <Select
                items={FB_OVER_90S_LABELS}
                value={settings.facebookOver90sDefaultBehavior}
                onValueChange={(v) => {
                  if (v) setSettings({ ...settings, facebookOver90sDefaultBehavior: v });
                }}
              >
                <SelectTrigger
                  id="settings-fb-over90"
                  className="bg-secondary-background text-foreground text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FALLBACK_PAGE_VIDEO">
                    Auto-fallback to Page Video (/{`{page-id}`}/videos)
                  </SelectItem>
                  <SelectItem value="PROMPT">Ask in Batch Compose</SelectItem>
                  <SelectItem value="TRIM_TO_90S">Prepare ≤ 90s trimmed derivative</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settings-media-url" className="text-xs font-bold">
                Custom public media base URL override (optional, leave blank to use auto Quick Tunnel)
              </Label>
              <Input
                id="settings-media-url"
                type="url"
                placeholder="https://media.yourdomain.com"
                value={settings.publicMediaBaseUrl}
                onChange={(e) =>
                  setSettings({ ...settings, publicMediaBaseUrl: e.target.value })
                }
              />
            </div>

            <div className="pt-1">
              <Button type="submit" disabled={saving} className="cursor-pointer font-bold">
                <Save className="size-4" aria-hidden="true" />
                <span>{saving ? "Saving…" : "Save settings"}</span>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
