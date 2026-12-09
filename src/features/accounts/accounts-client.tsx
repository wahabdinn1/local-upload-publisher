"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Link2,
  RefreshCw,
  Unplug,
  X,
} from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export type AccountSummary = {
  id: string;
  platform: string;
  platformAccountId: string;
  displayName: string;
  status: string;
  scopes: string;
  expiresAt: string | null;
  hasRefreshToken?: boolean;
  customUrl: string | null;
  canSetCustomThumbnails: boolean;
  canCreateContent?: boolean;
  linkedPageName?: string | null;
  followerCount?: number | null;
  videoCount?: number | null;
};

export type ProviderSpec = {
  id: "youtube" | "meta" | "tiktok";
  platforms: string[];
  phase: string;
  configured: boolean;
  redirectUri: string;
  envHint: string[];
  requirements: string[];
};

const PLATFORM_FILTERS = [
  { id: "ALL", label: "All" },
  { id: "YOUTUBE", label: "YouTube" },
  { id: "FACEBOOK", label: "Facebook" },
  { id: "INSTAGRAM", label: "Instagram" },
  { id: "TIKTOK", label: "TikTok" },
] as const;

export function AccountsClient({
  initialAccounts,
  providers,
  initialNowIso,
  callbackStatus,
}: {
  initialAccounts: AccountSummary[];
  providers: ProviderSpec[];
  initialNowIso?: string;
  callbackStatus: {
    connected?: string;
    channel?: string;
    error?: string;
  };
}) {
  const router = useRouter();
  const [disconnectedIds, setDisconnectedIds] = useState<string[]>([]);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<string>("ALL");
  const [includeCaptionsScope, setIncludeCaptionsScope] = useState(true);
  const [includeMetaBusinessScope, setIncludeMetaBusinessScope] = useState(true);
  const [includeMetaInsightsScope, setIncludeMetaInsightsScope] = useState(() =>
    initialAccounts.some((a) => a.scopes.includes("instagram_manage_insights"))
  );
  const [includeMetaCommentsScope, setIncludeMetaCommentsScope] = useState(() =>
    initialAccounts.some(
      (a) =>
        a.scopes.includes("instagram_manage_comments") ||
        a.scopes.includes("pages_manage_engagement")
    )
  );
  const [includeTikTokPublishScope, setIncludeTikTokPublishScope] = useState(true);
  const [includeTikTokProfileStatsScopes, setIncludeTikTokProfileStatsScopes] = useState(true);
  const [includeTikTokVideoListScope, setIncludeTikTokVideoListScope] = useState(true);
  const [connectingProvider, setConnectingProvider] = useState<
    "youtube" | "meta" | "tiktok" | null
  >(null);
  const [liveBanner, setLiveBanner] = useState<{
    connected?: string;
    channel?: string;
    error?: string;
  } | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<AccountSummary | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  const accounts = useMemo(
    () => initialAccounts.filter((a) => !disconnectedIds.includes(a.id)),
    [initialAccounts, disconnectedIds]
  );

  // Auto-collapse API checklists when a provider already has connected accounts
  const [openChecklists, setOpenChecklists] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const p of providers) {
      const hasAny = initialAccounts.some((a) => p.platforms.includes(a.platform));
      map[p.id] = p.id !== "tiktok" && (!p.configured || !hasAny);
    }
    return map;
  });

  const activeBanner = bannerDismissed ? {} : (liveBanner ?? callbackStatus);

  function dismissBanner() {
    setBannerDismissed(true);
    setLiveBanner(null);
    if (callbackStatus.connected || callbackStatus.channel || callbackStatus.error) {
      router.replace("/accounts");
    }
  }

  const [fallbackNowMs] = useState<number>(() => Date.now());
  const nowMs = initialNowIso ? Date.parse(initialNowIso) : fallbackNowMs;

  function isAccountExpired(acc: AccountSummary): boolean {
    if (!acc.expiresAt || acc.hasRefreshToken) return false;
    const exp = Date.parse(acc.expiresAt);
    return Number.isFinite(exp) && exp <= nowMs;
  }

  function accountNeedsReauth(acc: AccountSummary): boolean {
    return acc.status !== "CONNECTED" || isAccountExpired(acc);
  }

  function formatShortExpiry(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
  }

  const filteredAccounts = useMemo(
    () =>
      platformFilter === "ALL"
        ? accounts
        : accounts.filter((a) => a.platform === platformFilter),
    [accounts, platformFilter]
  );

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | {
            type?: string;
            platform?: string;
            ok?: boolean;
            channel?: string;
            error?: string;
          }
        | undefined;
      if (
        !data ||
        data.type !== "hubz-oauth-complete" ||
        (data.platform !== "youtube" && data.platform !== "meta" && data.platform !== "tiktok")
      ) {
        return;
      }

      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      setConnectingProvider(null);

      if (data.ok) {
        setBannerDismissed(false);
        setLiveBanner({ connected: data.platform, channel: data.channel });
        toast.success(
          data.platform === "meta"
            ? data.channel
              ? `Connected Meta accounts: ${data.channel}.`
              : "Connected Facebook & Instagram accounts."
            : data.platform === "tiktok"
              ? data.channel
                ? `Connected TikTok account "${data.channel}".`
                : "TikTok account connected."
              : data.channel
                ? `Connected YouTube channel "${data.channel}".`
                : "YouTube channel connected."
        );
        window.dispatchEvent(new Event("hubz:notifications-refresh"));
        router.refresh();
      } else {
        const msg =
          data.error ||
          (data.platform === "meta"
            ? "Failed to connect Meta accounts."
            : data.platform === "tiktok"
              ? "Failed to connect TikTok account."
              : "Failed to connect YouTube channel.");
        setBannerDismissed(false);
        setLiveBanner({ error: msg });
        toast.error(msg);
      }
    }

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, [router]);

  function openOAuthPopup(
    provider: "youtube" | "meta" | "tiktok",
    overrides?: { metaInsights?: boolean }
  ) {
    const metaInsights = overrides?.metaInsights ?? includeMetaInsightsScope;
    const metaQuery = `business=${includeMetaBusinessScope ? "1" : "0"}&insights=${metaInsights ? "1" : "0"}&comments=${includeMetaCommentsScope ? "1" : "0"}`;
    const tiktokQuery = `publish=${includeTikTokPublishScope ? "1" : "0"}&profile=${includeTikTokProfileStatsScopes ? "1" : "0"}&videoList=${includeTikTokVideoListScope ? "1" : "0"}`;
    const popupUrl =
      provider === "youtube"
        ? `/api/oauth/google/start?captions=${includeCaptionsScope ? "1" : "0"}&mode=popup`
        : provider === "tiktok"
          ? `/api/oauth/tiktok/start?${tiktokQuery}&mode=popup`
          : `/api/oauth/meta/start?${metaQuery}&mode=popup`;
    const fallbackPath =
      provider === "youtube"
        ? `/api/oauth/google/start?captions=${includeCaptionsScope ? "1" : "0"}`
        : provider === "tiktok"
          ? `/api/oauth/tiktok/start?${tiktokQuery}`
          : `/api/oauth/meta/start?${metaQuery}`;
    const windowName =
      provider === "youtube"
        ? "hubz_google_oauth"
        : provider === "tiktok"
          ? "hubz_tiktok_oauth"
          : "hubz_meta_oauth";

    const width = 540;
    const height = 680;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));

    const popup = window.open(
      popupUrl,
      windowName,
      `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`
    );

    if (!popup) {
      const fallbackUrl = new URL(fallbackPath, window.location.origin).toString();
      window.location.assign(fallbackUrl);
      return;
    }

    popup.focus();
    setConnectingProvider(provider);

    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
    }
    pollTimerRef.current = window.setInterval(() => {
      if (popup.closed) {
        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        setConnectingProvider(null);
      }
    }, 400);
  }

  async function copyUri(uri: string) {
    try {
      await navigator.clipboard.writeText(uri);
      toast.success("Redirect URI copied to clipboard.");
    } catch {
      toast.error("Could not copy Redirect URI to clipboard.");
    }
  }

  async function confirmDisconnect() {
    if (!disconnectTarget) return;
    setDisconnecting(true);
    try {
      const res = await fetch(`/api/accounts/${disconnectTarget.id}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to disconnect account.");
        return;
      }
      setDisconnectedIds((prev) => [...prev, disconnectTarget.id]);
      toast.success(`Disconnected ${disconnectTarget.displayName}.`);
      setDisconnectTarget(null);
      window.dispatchEvent(new Event("hubz:notifications-refresh"));
      router.refresh();
    } catch {
      toast.error("Network error while disconnecting account.");
    } finally {
      setDisconnecting(false);
    }
  }

  function toggleChecklist(id: string) {
    setOpenChecklists((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Connected accounts
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage connected social channels and OAuth permissions (tokens are encrypted locally).
          </p>
        </div>

        {/* Platform Filter Tabs */}
        {accounts.length > 0 && (
          <div
            role="tablist"
            aria-label="Filter connected channels by platform"
            className="inline-flex max-w-full flex-wrap rounded-base border-2 border-border bg-secondary-background p-1 gap-1 shadow-shadow"
          >
            {PLATFORM_FILTERS.map((f) => {
              const active = platformFilter === f.id;
              const count =
                f.id === "ALL"
                  ? accounts.length
                  : accounts.filter((a) => a.platform === f.id).length;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPlatformFilter(f.id)}
                  className={
                    active
                      ? "h-8 rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground cursor-pointer whitespace-nowrap"
                      : "h-8 rounded-base border-2 border-transparent px-3 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground cursor-pointer whitespace-nowrap"
                  }
                >
                  {f.label} <span className="tabular-num ml-1">{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {activeBanner.connected === "youtube" && (
        <div
          role="status"
          className="pill-success flex items-center justify-between gap-2.5 rounded-base px-4 py-3 text-sm font-bold shadow-shadow"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              YouTube channel{" "}
              {activeBanner.channel ? `"${activeBanner.channel}" ` : ""}
              connected and encrypted in SQLite. Ready for native publishAt scheduling.
            </span>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss status message"
            className="shrink-0 cursor-pointer rounded-base p-1 hover:opacity-75"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {activeBanner.connected === "meta" && (
        <div
          role="status"
          className="pill-success flex items-center justify-between gap-2.5 rounded-base px-4 py-3 text-sm font-bold shadow-shadow"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Meta connected ({activeBanner.channel || "Facebook & Instagram"}). Page tokens are
              encrypted in SQLite and ready for Facebook Reels, Page Video, and Instagram Reels.
            </span>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss status message"
            className="shrink-0 cursor-pointer rounded-base p-1 hover:opacity-75"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {activeBanner.connected === "tiktok" && (
        <div
          role="status"
          className="pill-success flex items-center justify-between gap-2.5 rounded-base px-4 py-3 text-sm font-bold shadow-shadow"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              TikTok account{" "}
              {activeBanner.channel ? `"${activeBanner.channel}" ` : ""}
              connected and encrypted in SQLite. Ready for Direct Post (video.publish), Inbox Drafts
              (video.upload), and Analytics sync (video.list).
            </span>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss status message"
            className="shrink-0 cursor-pointer rounded-base p-1 hover:opacity-75"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {activeBanner.error && (
        <div
          role="alert"
          className="pill-error flex items-start justify-between gap-2.5 rounded-base px-4 py-3 text-sm font-bold shadow-shadow"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{activeBanner.error}</span>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss error message"
            className="shrink-0 cursor-pointer rounded-base p-1 hover:opacity-75"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Section 1: Compact Connected Channels Table */}
      <section aria-label="Connected channels" className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-lg font-bold tracking-tight text-foreground">
            Connected channels ({filteredAccounts.length})
          </h2>
          {accounts.length > 1 && (
            <p className="text-xs text-muted-foreground">
              Disconnect unused Pages to keep Batch Compose focused.
            </p>
          )}
        </div>

        <div className="neo-card overflow-x-auto">
          {filteredAccounts.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <p className="text-sm font-bold text-foreground">
                {accounts.length === 0
                  ? "No channels connected yet"
                  : `No ${platformFilter.toLowerCase()} accounts connected`}
              </p>
              <p className="text-xs text-muted-foreground">
                {accounts.length === 0
                  ? "Connect YouTube, Meta (Facebook & Instagram), or TikTok below to start live publishing."
                  : "Switch back to All or connect this platform in Integrations below."}
              </p>
            </div>
          ) : (
            <Table className="border-0">
              <TableHeader>
                <TableRow className="table-head-wash">
                  <TableHead className="font-heading font-bold text-foreground">
                    Platform
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Channel / Page
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Capabilities
                  </TableHead>
                  <TableHead className="font-heading font-bold text-foreground">
                    Status
                  </TableHead>
                  <TableHead className="text-right font-heading font-bold text-foreground">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredAccounts.map((acc) => {
                  const isYouTube = acc.platform === "YOUTUBE";
                  const hasCaptionsScope = acc.scopes.includes("youtube.force-ssl");
                  const providerKey = isYouTube
                    ? "youtube"
                    : acc.platform === "TIKTOK"
                      ? "tiktok"
                      : "meta";
                  const providerConfigured = providers.find((p) => p.id === providerKey)?.configured;

                  return (
                    <TableRow key={acc.id} className="row-interactive bg-secondary-background">
                      <TableCell className="py-3">
                        <PlatformBadge platform={acc.platform} />
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-bold text-foreground truncate max-w-[260px]">
                            {acc.displayName}
                          </div>
                          {(() => {
                            const subtitle = acc.customUrl
                              ? acc.customUrl.toLowerCase() === acc.displayName.toLowerCase()
                                ? null
                                : acc.customUrl
                              : acc.platform === "FACEBOOK" && acc.platformAccountId.length > 8
                                ? `Page ID …${acc.platformAccountId.slice(-6)}`
                                : acc.platform === "TIKTOK" && acc.platformAccountId.length > 16
                                  ? `Account …${acc.platformAccountId.slice(-8)}`
                                  : acc.platformAccountId;
                            return subtitle ? (
                              <div
                                className="font-mono text-xs text-muted-foreground truncate max-w-[260px]"
                                title={acc.customUrl || acc.platformAccountId}
                              >
                                {subtitle}
                              </div>
                            ) : null;
                          })()}
                          {acc.platform === "TIKTOK" &&
                            (acc.followerCount != null || acc.videoCount != null) && (
                              <div className="tabular-num text-xs text-muted-foreground">
                                {[
                                  acc.followerCount != null
                                    ? `${acc.followerCount} ${acc.followerCount === 1 ? "follower" : "followers"}`
                                    : null,
                                  acc.videoCount != null
                                    ? `${acc.videoCount} ${acc.videoCount === 1 ? "video" : "videos"}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(", ")}
                              </div>
                            )}
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isYouTube && hasCaptionsScope && (
                            <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                              Captions OK
                            </span>
                          )}
                          {isYouTube && acc.canSetCustomThumbnails && (
                            <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                              Thumbnails OK
                            </span>
                          )}
                          {acc.platform === "FACEBOOK" && acc.canCreateContent && (
                            <span
                              title="Page CREATE_CONTENT task granted"
                              className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold"
                            >
                              Publishing OK
                            </span>
                          )}
                          {acc.platform === "FACEBOOK" &&
                            acc.scopes.includes("pages_manage_engagement") && (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Comments OK
                              </span>
                            )}
                          {acc.platform === "INSTAGRAM" && acc.linkedPageName && (
                            <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                              Page: {acc.linkedPageName}
                            </span>
                          )}
                          {acc.platform === "INSTAGRAM" &&
                            acc.scopes.includes("instagram_manage_insights") && (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Insights OK
                              </span>
                            )}
                          {acc.platform === "INSTAGRAM" &&
                            acc.scopes.includes("instagram_manage_comments") && (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Comments OK
                              </span>
                            )}
                          {acc.platform === "TIKTOK" &&
                            (acc.scopes.includes("video.publish") &&
                            acc.scopes.includes("video.upload") ? (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Direct Post &amp; Drafts
                              </span>
                            ) : acc.scopes.includes("video.publish") ? (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Direct Post
                              </span>
                            ) : acc.scopes.includes("video.upload") ? (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Inbox Drafts
                              </span>
                            ) : null)}
                          {acc.platform === "TIKTOK" &&
                            acc.scopes.includes("video.list") && (
                              <span className="pill-neutral rounded-base px-1.5 py-0.5 text-[11px] font-bold">
                                Analytics OK
                              </span>
                            )}
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        {(() => {
                          const expired = isAccountExpired(acc);
                          const needsReauth = accountNeedsReauth(acc);
                          return (
                            <div className="space-y-1">
                              {needsReauth ? (
                                <span className="pill-warning rounded-base px-2 py-0.5 text-xs font-bold whitespace-nowrap">
                                  {expired ? "Token expired" : "Reauth needed"}
                                </span>
                              ) : (
                                <span className="pill-success rounded-base px-2 py-0.5 text-xs font-bold whitespace-nowrap">
                                  Active
                                </span>
                              )}
                              <div className="text-[11px] text-muted-foreground whitespace-nowrap">
                                {acc.hasRefreshToken
                                  ? "Auto-refreshing"
                                  : acc.expiresAt
                                    ? `${expired ? "Expired" : "Expires"} ${formatShortExpiry(acc.expiresAt)}`
                                    : acc.platform === "FACEBOOK" || acc.platform === "INSTAGRAM"
                                      ? "Long-lived Page token"
                                      : "Token stored"}
                              </div>
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {providerConfigured &&
                            acc.platform === "INSTAGRAM" &&
                            !acc.scopes.includes("instagram_manage_insights") && (
                              <Button
                                type="button"
                                size="xs"
                                variant="neutral"
                                onClick={() => {
                                  setIncludeMetaInsightsScope(true);
                                  openOAuthPopup("meta", { metaInsights: true });
                                }}
                                disabled={connectingProvider !== null}
                                className="cursor-pointer font-bold"
                              >
                                <RefreshCw
                                  className={`size-3.5 ${connectingProvider === "meta" ? "motion-safe:animate-spin" : ""}`}
                                  aria-hidden="true"
                                />
                                <span>Enable Insights</span>
                              </Button>
                            )}
                          {providerConfigured && (
                            <Button
                              type="button"
                              size="xs"
                              variant={accountNeedsReauth(acc) ? "default" : "neutral"}
                              onClick={() => openOAuthPopup(providerKey)}
                              disabled={connectingProvider !== null}
                              className="cursor-pointer font-bold"
                            >
                              <RefreshCw
                                className={`size-3.5 ${connectingProvider === providerKey ? "motion-safe:animate-spin" : ""}`}
                                aria-hidden="true"
                              />
                              <span>
                                {connectingProvider === providerKey
                                  ? "Reconnecting…"
                                  : "Reconnect"}
                              </span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="xs"
                            variant="neutral"
                            onClick={() => setDisconnectTarget(acc)}
                            className="cursor-pointer font-bold"
                          >
                            <Unplug className="size-3.5" aria-hidden="true" />
                            <span>Disconnect</span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </section>

      {/* Section 2: Consolidated Provider Strips + Collapsible API Checklists */}
      <section aria-label="Integrations and OAuth setup" className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight text-foreground">
          Integrations &amp; OAuth
        </h2>

        <div className="neo-card divide-y-2 divide-border overflow-hidden">
          {providers.map((provider) => {
            const connectedCount = accounts.filter((a) =>
              provider.platforms.includes(a.platform)
            ).length;
            const hasReauth = accounts.some(
              (a) => provider.platforms.includes(a.platform) && accountNeedsReauth(a)
            );
            const checklistOpen = Boolean(openChecklists[provider.id]);

            const statusLabel =
              hasReauth
                ? "Reauth required"
                : connectedCount > 0
                  ? `${connectedCount} connected`
                  : provider.configured
                    ? "Ready to connect"
                    : provider.id === "tiktok"
                      ? "Assisted ready"
                      : "Env missing";
            const statusClass =
              hasReauth
                ? "pill-warning"
                : connectedCount > 0
                  ? "pill-success"
                  : provider.id === "tiktok" || provider.configured
                    ? "pill-info"
                    : "pill-neutral";

            return (
              <div key={provider.id} className="p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {provider.platforms.map((pl) => (
                      <PlatformBadge key={pl} platform={pl} />
                    ))}
                    <span className="pill-neutral rounded-base px-2 py-0.5 text-xs font-bold">
                      {provider.phase}
                    </span>
                    <span className={`${statusClass} rounded-base px-2 py-0.5 text-xs font-bold`}>
                      {statusLabel}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {provider.configured && (
                      <Button
                        type="button"
                        size="sm"
                        variant={connectedCount > 0 ? "neutral" : "default"}
                        onClick={() =>
                          openOAuthPopup(provider.id as "youtube" | "meta" | "tiktok")
                        }
                        disabled={connectingProvider !== null}
                        className="cursor-pointer font-bold"
                      >
                        <Link2 className="size-4" aria-hidden="true" />
                        <span>
                          {connectingProvider === provider.id
                            ? provider.id === "youtube"
                              ? "Waiting for Google sign-in…"
                              : provider.id === "tiktok"
                                ? "Waiting for TikTok sign-in…"
                                : "Waiting for Meta sign-in…"
                            : provider.id === "youtube"
                              ? connectedCount > 0
                                ? "Connect another channel"
                                : "Connect YouTube"
                              : provider.id === "tiktok"
                                ? connectedCount > 0
                                  ? "Reconnect TikTok"
                                  : "Connect TikTok"
                                : connectedCount > 0
                                  ? "Sync / Reconnect Meta"
                                  : "Connect Facebook & Instagram"}
                        </span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="xs"
                      variant="neutral"
                      aria-expanded={checklistOpen}
                      onClick={() => toggleChecklist(provider.id)}
                      className="cursor-pointer font-bold"
                    >
                      {checklistOpen ? (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      )}
                      <span>API checklist ({provider.requirements.length})</span>
                    </Button>
                  </div>
                </div>

                {/* Inline scope toggle or missing .env helper */}
                {provider.id === "youtube" && (
                  provider.configured ? (
                    <label
                      title="Requests youtube.force-ssl scope"
                      className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                    >
                      <Checkbox
                        checked={includeCaptionsScope}
                        onCheckedChange={(v) => setIncludeCaptionsScope(Boolean(v))}
                      />
                      <span>
                        <strong className="text-foreground">Automatic .srt captions:</strong> upload
                        subtitle files with YouTube Shorts
                      </span>
                    </label>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-muted-foreground">
                        Add <code className="font-mono font-bold text-foreground">GOOGLE_CLIENT_ID</code> and{" "}
                        <code className="font-mono font-bold text-foreground">GOOGLE_CLIENT_SECRET</code> in{" "}
                        <code className="font-mono">.env</code>. Redirect URI:{" "}
                        <code className="font-mono text-foreground">{provider.redirectUri}</code>
                      </p>
                      <Button
                        type="button"
                        size="xs"
                        variant="neutral"
                        onClick={() => copyUri(provider.redirectUri)}
                        className="cursor-pointer font-bold"
                      >
                        <Copy className="size-3" aria-hidden="true" />
                        <span>Copy URI</span>
                      </Button>
                    </div>
                  )
                )}

                {provider.id === "meta" && (
                  provider.configured ? (
                    <div className="space-y-2">
                      <label
                        title="Requests business_management scope"
                        className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                      >
                        <Checkbox
                          checked={includeMetaBusinessScope}
                          onCheckedChange={(v) => setIncludeMetaBusinessScope(Boolean(v))}
                        />
                        <span>
                          <strong className="text-foreground">Business Portfolio pages:</strong>{" "}
                          include Pages managed in Meta Business Suite
                        </span>
                      </label>
                      <label
                        title="Requests instagram_manage_insights scope"
                        className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                      >
                        <Checkbox
                          checked={includeMetaInsightsScope}
                          onCheckedChange={(v) => setIncludeMetaInsightsScope(Boolean(v))}
                        />
                        <span>
                          <strong className="text-foreground">Instagram Reel analytics:</strong>{" "}
                          sync views, reach, and saves
                        </span>
                      </label>
                      <label
                        title="Requests pages_manage_engagement and instagram_manage_comments scopes"
                        className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                      >
                        <Checkbox
                          checked={includeMetaCommentsScope}
                          onCheckedChange={(v) => setIncludeMetaCommentsScope(Boolean(v))}
                        />
                        <span>
                          <strong className="text-foreground">Auto-post first comment:</strong>{" "}
                          publish pinned comments on Facebook &amp; Instagram
                        </span>
                      </label>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-muted-foreground">
                        Add <code className="font-mono font-bold text-foreground">META_APP_ID</code> and{" "}
                        <code className="font-mono font-bold text-foreground">META_APP_SECRET</code> in{" "}
                        <code className="font-mono">.env</code>. Redirect URI:{" "}
                        <code className="font-mono text-foreground">{provider.redirectUri}</code>
                      </p>
                      <Button
                        type="button"
                        size="xs"
                        variant="neutral"
                        onClick={() => copyUri(provider.redirectUri)}
                        className="cursor-pointer font-bold"
                      >
                        <Copy className="size-3" aria-hidden="true" />
                        <span>Copy URI</span>
                      </Button>
                    </div>
                  )
                )}

                {provider.id === "tiktok" && (
                  <div className="space-y-2">
                    {provider.configured && (
                      <div className="space-y-2">
                        <label
                          title="Requests video.publish scope"
                          className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Checkbox
                            checked={includeTikTokPublishScope}
                            onCheckedChange={(v) => setIncludeTikTokPublishScope(Boolean(v))}
                          />
                          <span>
                            <strong className="text-foreground">Direct Post:</strong> publish
                            directly with caption (Private in Sandbox until approved)
                          </span>
                        </label>
                        <label
                          title="Requests user.info.profile and user.info.stats scopes"
                          className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Checkbox
                            checked={includeTikTokProfileStatsScopes}
                            onCheckedChange={(v) =>
                              setIncludeTikTokProfileStatsScopes(Boolean(v))
                            }
                          />
                          <span>
                            <strong className="text-foreground">Profile &amp; follower stats:</strong>{" "}
                            display @username, followers, and video counts
                          </span>
                        </label>
                        <label
                          title="Requests video.list scope"
                          className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Checkbox
                            checked={includeTikTokVideoListScope}
                            onCheckedChange={(v) => setIncludeTikTokVideoListScope(Boolean(v))}
                          />
                          <span>
                            <strong className="text-foreground">Video analytics sync:</strong>{" "}
                            pull TikTok views, likes, comments, and shares
                          </span>
                        </label>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-muted-foreground">
                        {provider.configured ? (
                          <>
                            OAuth ready (<code className="font-mono">user.info.basic</code>
                            {includeTikTokProfileStatsScopes ? (
                              <>
                                , <code className="font-mono">user.info.profile</code>,{" "}
                                <code className="font-mono">user.info.stats</code>
                              </>
                            ) : null}
                            , <code className="font-mono">video.upload</code>
                            {includeTikTokPublishScope ? (
                              <>
                                , <code className="font-mono">video.publish</code>
                              </>
                            ) : null}
                            {includeTikTokVideoListScope ? (
                              <>
                                , <code className="font-mono">video.list</code>
                              </>
                            ) : null}
                            ). Redirect URI:{" "}
                            <code className="font-mono text-foreground">{provider.redirectUri}</code>
                          </>
                        ) : (
                          <>
                            Optional: add{" "}
                            <code className="font-mono font-bold text-foreground">TIKTOK_CLIENT_KEY</code>{" "}
                            and{" "}
                            <code className="font-mono font-bold text-foreground">TIKTOK_CLIENT_SECRET</code>{" "}
                            in <code className="font-mono">.env</code> for Direct Post / Inbox Drafts. Redirect URI:{" "}
                            <code className="font-mono text-foreground">{provider.redirectUri}</code>
                          </>
                        )}
                      </p>
                      <Button
                        type="button"
                        size="xs"
                        variant="neutral"
                        onClick={() => copyUri(provider.redirectUri)}
                        className="cursor-pointer font-bold"
                      >
                        <Copy className="size-3" aria-hidden="true" />
                        <span>Copy URI</span>
                      </Button>
                    </div>
                  </div>
                )}

                {checklistOpen && (
                  <ul className="space-y-1.5 border-t-2 border-border pt-3 text-xs text-muted-foreground leading-relaxed">
                    {provider.requirements.map((req, i) => (
                      <li key={i} className="flex gap-2.5">
                        <span className="tabular-num font-mono font-bold text-foreground shrink-0">
                          {i + 1}.
                        </span>
                        <span>{req}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <AlertDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(o) => !o && setDisconnectTarget(null)}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect account?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes stored OAuth tokens for{" "}
              <strong>{disconnectTarget?.displayName}</strong> from Local Social Publisher.
              Existing posts already scheduled on the platform are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Keep connected</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDisconnect}
              disabled={disconnecting}
              className="cursor-pointer bg-destructive text-destructive-foreground"
            >
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
