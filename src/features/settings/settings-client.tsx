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
  initialWorkerOnline = true,
  hubzProjectsRoot,
  mediaRoot,
}: {
  initialSettings: Record<string, string>;
  initialWorkerOnline?: boolean;
  hubzProjectsRoot: string;
  mediaRoot: string;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [savedDefaults, setSavedDefaults] = useState({
    defaultYoutubeCategoryId: initialSettings.defaultYoutubeCategoryId ?? "27",
    publicMediaBaseUrl: initialSettings.publicMediaBaseUrl ?? "",
  });
  const [workerOnline, setWorkerOnline] = useState(initialWorkerOnline);
  const [saving, setSaving] = useState(false);
  const [defaultsError, setDefaultsError] = useState<string | null>(null);
  const [togglingTunnel, setTogglingTunnel] = useState(false);
  const [togglingWatcher, setTogglingWatcher] = useState(false);

  const isDefaultsDirty =
    (settings.defaultYoutubeCategoryId ?? "27") !== savedDefaults.defaultYoutubeCategoryId ||
    (settings.publicMediaBaseUrl ?? "").trim() !== savedDefaults.publicMediaBaseUrl.trim();

  useEffect(() => {
    function handleWorkerStatus(event: Event) {
      const custom = event as CustomEvent<{ workerOnline?: boolean }>;
      if (typeof custom.detail?.workerOnline === "boolean") {
        setWorkerOnline(custom.detail.workerOnline);
      }
    }
    window.addEventListener("hubz:worker-status", handleWorkerStatus);
    return () => window.removeEventListener("hubz:worker-status", handleWorkerStatus);
  }, []);

  const tunnelEnabled = settings.enableInstagramTunnel === "true";
  const tunnelStatus = settings["worker.tunnelStatus"] ?? (tunnelEnabled ? "STARTING" : "OFF");
  const activeTunnelUrl = settings["worker.activeTunnelUrl"] ?? "";

  const autoImportEnabled = settings.enableAutoImportWatcher === "true";
  const autoImportLastScanAt = settings["worker.autoImportLastScanAt"] ?? "";
  const autoImportLastSlugs = settings["worker.autoImportLastImportedSlugs"] ?? "";

  // Auto-poll live tunnel URL while worker is starting cloudflared (bounded to 12 polls / ~30s, pauses when hidden)
  useEffect(() => {
    if (
      !tunnelEnabled ||
      tunnelStatus === "ONLINE" ||
      tunnelStatus === "CUSTOM_URL" ||
      tunnelStatus.startsWith("ERROR:")
    ) {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      attempts += 1;
      if (attempts > 12) {
        window.clearInterval(timer);
        return;
      }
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
    const previous = {
      enableInstagramTunnel: settings.enableInstagramTunnel,
      "worker.tunnelStatus": settings["worker.tunnelStatus"],
      "worker.activeTunnelUrl": settings["worker.activeTunnelUrl"],
    };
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
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSettings((prev) => ({ ...prev, ...previous }));
        toast.error(data.error ?? "Failed to update Instagram tunnel setting.");
        return;
      }
      toast.success(
        nextChecked
          ? workerOnline
            ? "Cloudflare Quick Tunnel enabled. Local worker will bring it online within ~5 seconds."
            : "Cloudflare Quick Tunnel enabled. Start the local worker to bring it online."
          : "Cloudflare Quick Tunnel disabled. Instagram will use direct rupload."
      );
    } catch {
      setSettings((prev) => ({ ...prev, ...previous }));
      toast.error("Network error while updating Instagram tunnel setting.");
    } finally {
      setTogglingTunnel(false);
    }
  }

  async function handleToggleAutoImport(nextChecked: boolean) {
    const nextVal = nextChecked ? "true" : "false";
    const prevVal = settings.enableAutoImportWatcher;
    setTogglingWatcher(true);
    setSettings((prev) => ({ ...prev, enableAutoImportWatcher: nextVal }));
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enableAutoImportWatcher: nextVal }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSettings((prev) => ({ ...prev, enableAutoImportWatcher: prevVal }));
        toast.error(data.error ?? "Failed to update folder watcher setting.");
        return;
      }
      toast.success(
        nextChecked
          ? workerOnline
            ? "Auto-Import Folder Watcher enabled. New rendered projects will import into Library automatically."
            : "Auto-Import Folder Watcher enabled. Start the local worker to begin scanning."
          : "Auto-Import Folder Watcher paused."
      );
    } catch {
      setSettings((prev) => ({ ...prev, enableAutoImportWatcher: prevVal }));
      toast.error("Network error while updating folder watcher setting.");
    } finally {
      setTogglingWatcher(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setDefaultsError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultYoutubeCategoryId: settings.defaultYoutubeCategoryId,
          publicMediaBaseUrl: settings.publicMediaBaseUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: Record<string, string>;
        error?: string;
      };
      if (!res.ok) {
        const msg = data.error ?? "Failed to save settings.";
        setDefaultsError(msg);
        toast.error(msg);
        return;
      }
      if (data.settings) {
        setSettings(data.settings);
        setSavedDefaults({
          defaultYoutubeCategoryId: data.settings.defaultYoutubeCategoryId ?? "27",
          publicMediaBaseUrl: data.settings.publicMediaBaseUrl ?? "",
        });
      }
      toast.success("Publishing defaults saved.");
    } catch {
      const msg = "Network error while saving settings.";
      setDefaultsError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Tunnel URL copied to clipboard.");
    } catch {
      toast.error("Could not copy tunnel URL to clipboard.");
    }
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

              {tunnelEnabled && !workerOnline && (
                <p className="pill-warning rounded-base px-3 py-2 font-bold">
                  Local worker is currently standby. Start the worker to bring the tunnel online.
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

              {autoImportEnabled && !workerOnline && (
                <p className="pill-warning rounded-base px-3 py-2 font-bold">
                  Local worker is currently standby. Start the worker so folder scanning runs.
                </p>
              )}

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

            <div className="space-y-1.5">
              <Label htmlFor="settings-media-url" className="text-xs font-bold">
                Custom public media base URL override (optional, leave blank to use auto Quick Tunnel)
              </Label>
              <Input
                id="settings-media-url"
                type="url"
                placeholder="https://media.yourdomain.com"
                value={settings.publicMediaBaseUrl}
                aria-invalid={Boolean(defaultsError)}
                aria-describedby={defaultsError ? "settings-media-url-error" : undefined}
                onChange={(e) => {
                  if (defaultsError) setDefaultsError(null);
                  setSettings({ ...settings, publicMediaBaseUrl: e.target.value });
                }}
              />
              {defaultsError && (
                <p
                  id="settings-media-url-error"
                  role="alert"
                  className="text-xs font-bold text-destructive"
                >
                  {defaultsError}
                </p>
              )}
            </div>

            <div className="pt-1">
              <Button
                type="submit"
                disabled={saving || !isDefaultsDirty}
                className="cursor-pointer font-bold"
              >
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
