"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  FolderPlus,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  ActionableNotificationsPayload,
  NotificationCategory,
  NotificationItem,
} from "@/server/notifications";

function CategoryIcon({ category }: { category: NotificationCategory }) {
  switch (category) {
    case "unimported_projects":
      return <FolderPlus className="size-4 shrink-0" aria-hidden="true" />;
    case "failed_jobs":
      return <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />;
    case "action_required":
      return <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />;
    case "kit_drift":
    case "queued_kit_drift":
      return <Sparkles className="size-4 shrink-0" aria-hidden="true" />;
    case "account_reconnect":
      return <KeyRound className="size-4 shrink-0" aria-hidden="true" />;
    case "worker_standby":
      return <WifiOff className="size-4 shrink-0" aria-hidden="true" />;
  }
}

const EMPTY_NOTIFICATIONS: ActionableNotificationsPayload = {
  totalCount: 0,
  items: [],
  workerOnline: false,
  generatedAt: "",
};

export function NotificationBell() {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ActionableNotificationsPayload>(EMPTY_NOTIFICATIONS);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchLatest = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as ActionableNotificationsPayload;
      setData(next);
      window.dispatchEvent(
        new CustomEvent("hubz:worker-status", { detail: { workerOnline: next.workerOnline } })
      );
    } catch {
      // Keep last known notifications on transient network error
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadSilent = async () => {
      try {
        const res = await fetch("/api/notifications", { cache: "no-store" });
        if (!res.ok || !active) return;
        const next = (await res.json()) as ActionableNotificationsPayload;
        if (!active) return;
        setData(next);
        window.dispatchEvent(
          new CustomEvent("hubz:worker-status", { detail: { workerOnline: next.workerOnline } })
        );
      } catch {
        // Ignore transient poll errors
      }
    };
    void loadSilent();
    const onRefresh = () => void loadSilent();
    window.addEventListener("hubz:notifications-refresh", onRefresh);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadSilent();
      }
    }, 60_000);
    return () => {
      active = false;
      window.removeEventListener("hubz:notifications-refresh", onRefresh);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handleToggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      void fetchLatest(false);
    }
  }

  async function handleQuickAction(item: NotificationItem) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      if (item.actionType === "import_projects" && item.slugs && item.slugs.length > 0) {
        const res = await fetch("/api/hubz-import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slugs: item.slugs }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          results?: Array<{ status: string }>;
          error?: string;
        };
        if (!res.ok) {
          toast.error(body.error ?? "Failed to import projects.");
          return;
        }
        const importedCount = (body.results ?? []).filter((r) => r.status === "imported").length;
        toast.success(
          `Imported ${importedCount} ${importedCount === 1 ? "project" : "projects"} into Library.`
        );
      } else if (item.actionType === "retry_failed") {
        const res = await fetch("/api/queue/retry-all", { method: "POST" });
        const body = (await res.json().catch(() => ({}))) as {
          retried?: number;
          error?: string;
        };
        if (!res.ok) {
          toast.error(body.error ?? "Failed to retry jobs.");
          return;
        }
        toast.success(
          `Queued ${body.retried ?? item.count} failed ${(body.retried ?? item.count) === 1 ? "job" : "jobs"} for retry.`
        );
      }
      await fetchLatest(true);
      router.refresh();
    } catch {
      toast.error("Network error while running action.");
    } finally {
      setBusyId(null);
    }
  }

  const hasError = data.items.some((i) => i.severity === "error");
  const badgeText = data.totalCount > 99 ? "99+" : String(data.totalCount);

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="neutral"
        size="icon-sm"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          data.totalCount > 0
            ? `Notifications (${data.totalCount} items need attention)`
            : "Notifications (all caught up)"
        }
        title={data.totalCount > 0 ? `${data.totalCount} notifications` : "Notifications"}
        className="relative cursor-pointer"
      >
        <Bell className="size-4" aria-hidden="true" />
        {data.totalCount > 0 && (
          <span
            className={
              hasError
                ? "pill-error tabular-num pointer-events-none absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-base px-1 font-mono text-[10px] leading-none font-bold"
                : "tabular-num pointer-events-none absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-base border-2 border-border bg-main px-1 font-mono text-[10px] leading-none font-bold text-main-foreground"
            }
          >
            {badgeText}
          </span>
        )}
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed top-18 right-3 z-50 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-base border-2 border-border bg-secondary-background shadow-shadow sm:absolute sm:top-full sm:right-0 sm:mt-2"
        >
          <div className="flex items-center justify-between gap-2 border-b-2 border-border bg-background px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="font-heading text-xs font-bold text-foreground">
                Notifications
              </span>
              {data.totalCount > 0 && (
                <span className="tabular-num rounded-base border border-border bg-main px-1.5 py-0.5 font-mono text-[10px] leading-none font-bold text-main-foreground">
                  {badgeText}
                </span>
              )}
            </div>
            <Button
              type="button"
              size="icon-xs"
              variant="neutral"
              disabled={loading}
              onClick={() => void fetchLatest(false)}
              aria-label="Refresh notifications"
              title="Refresh notifications"
              className="cursor-pointer"
            >
              <RefreshCw
                className={loading ? "size-3.5 animate-spin" : "size-3.5"}
                aria-hidden="true"
              />
            </Button>
          </div>

          {data.items.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
              <CheckCircle2 className="size-6 text-foreground" aria-hidden="true" />
              <p className="text-xs font-bold text-foreground">All caught up</p>
              <p className="text-[11px] text-muted-foreground">
                No unimported projects, failed jobs, or kit updates waiting.
              </p>
            </div>
          ) : (
            <ul className="max-h-[70vh] divide-y-2 divide-border overflow-y-auto">
              {data.items.map((item) => {
                const isBusy = busyId === item.id;
                const accentClass =
                  item.severity === "error"
                    ? "border-l-4 border-l-destructive"
                    : item.severity === "warning"
                      ? "border-l-4 border-l-main"
                      : "border-l-4 border-l-foreground";

                return (
                  <li
                    key={item.id}
                    className={`${accentClass} space-y-2 bg-secondary-background px-3.5 py-3 text-xs`}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 text-foreground">
                        <CategoryIcon category={item.category} />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-bold text-foreground leading-snug">
                          {item.title}
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                          {item.description}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                      <Link
                        href={item.href}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-80"
                      >
                        <span>{item.hrefLabel}</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                      {item.actionType && item.actionLabel && (
                        <Button
                          type="button"
                          size="xs"
                          variant={item.severity === "error" ? "neutral" : "default"}
                          disabled={Boolean(busyId)}
                          onClick={() => void handleQuickAction(item)}
                          className="cursor-pointer font-bold"
                        >
                          {isBusy ? (
                            <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
                          ) : item.actionType === "retry_failed" ? (
                            <RotateCcw className="size-3" aria-hidden="true" />
                          ) : (
                            <FolderPlus className="size-3" aria-hidden="true" />
                          )}
                          <span>{isBusy ? "Working…" : item.actionLabel}</span>
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
