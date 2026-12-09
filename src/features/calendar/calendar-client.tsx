"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, Clock, ExternalLink, RefreshCw, Send } from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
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
import { Textarea } from "@/components/ui/textarea";
import {
  formatJakartaDateTime,
  jakartaLocalInputToUtc,
  utcToJakartaLocalInput,
} from "@/lib/time";

type CalendarJob = {
  id: string;
  videoId?: string;
  platform: string;
  status: string;
  title: string;
  rawTitle?: string | null;
  caption?: string;
  durationMs?: number | null;
  publishedUrl?: string | null;
  scheduledAtUtc: string;
};

const PLATFORM_FILTERS = ["ALL", "YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] as const;

function toJakartaDateKey(date: Date): string {
  return utcToJakartaLocalInput(date).slice(0, 10);
}

function dateKeyToPickerDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function pickerDateToDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function CalendarClient({
  jobs,
  initialTodayKey,
}: {
  jobs: CalendarJob[];
  initialTodayKey: string;
}) {
  const router = useRouter();
  const [localJobs, setLocalJobs] = useState<CalendarJob[]>(jobs);
  const [prevJobs, setPrevJobs] = useState<CalendarJob[]>(jobs);
  if (jobs !== prevJobs) {
    setPrevJobs(jobs);
    setLocalJobs(jobs);
  }
  const todayDate = useMemo(() => dateKeyToPickerDate(initialTodayKey), [initialTodayKey]);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(todayDate);
  const [month, setMonth] = useState<Date>(todayDate);
  const [platformFilter, setPlatformFilter] =
    useState<(typeof PLATFORM_FILTERS)[number]>("ALL");
  const [syncing, setSyncing] = useState(false);
  const [editTarget, setEditTarget] = useState<CalendarJob | null>(null);
  const [editWib, setEditWib] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editCaption, setEditCaption] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const selectedKey = selectedDate ? pickerDateToDateKey(selectedDate) : null;

  const platformJobs = useMemo(
    () =>
      platformFilter === "ALL"
        ? localJobs
        : localJobs.filter((j) => j.platform === platformFilter),
    [localJobs, platformFilter]
  );

  const dayJobs = useMemo(() => {
    if (!selectedKey) return platformJobs;
    return platformJobs.filter(
      (j) => toJakartaDateKey(new Date(j.scheduledAtUtc)) === selectedKey
    );
  }, [platformJobs, selectedKey]);

  const { failedDates, upcomingDates, publishedDates, totalBusyDays } = useMemo(() => {
    const statusByDay = new Map<string, Set<string>>();
    for (const j of platformJobs) {
      const key = toJakartaDateKey(new Date(j.scheduledAtUtc));
      const set = statusByDay.get(key) ?? new Set<string>();
      set.add(j.status);
      statusByDay.set(key, set);
    }
    const failed: Date[] = [];
    const upcoming: Date[] = [];
    const published: Date[] = [];
    for (const [key, statuses] of statusByDay.entries()) {
      const d = dateKeyToPickerDate(key);
      if (statuses.has("FAILED")) {
        failed.push(d);
      } else if (
        statuses.has("SCHEDULED") ||
        statuses.has("READY") ||
        statuses.has("PROCESSING") ||
        statuses.has("RETRY_WAIT") ||
        statuses.has("PLATFORM_SCHEDULED") ||
        statuses.has("ACTION_REQUIRED")
      ) {
        upcoming.push(d);
      } else {
        published.push(d);
      }
    }
    return {
      failedDates: failed,
      upcomingDates: upcoming,
      publishedDates: published,
      totalBusyDays: statusByDay.size,
    };
  }, [platformJobs]);

  function openQuickReschedule(job: CalendarJob) {
    setEditTarget(job);
    setEditWib(utcToJakartaLocalInput(new Date(job.scheduledAtUtc)));
    setEditTitle(job.rawTitle ?? "");
    setEditCaption(job.caption ?? "");
  }

  async function handleSaveQuickEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget || !editWib) return;
    let nextUtc: Date;
    try {
      nextUtc = jakartaLocalInputToUtc(editWib);
    } catch {
      toast.error("Invalid WIB date and time.");
      return;
    }
    const supportsTitle = editTarget.platform === "YOUTUBE" || editTarget.platform === "FACEBOOK";
    const cleanCaption = editCaption.trim();
    if (editTarget.caption !== undefined && !cleanCaption) {
      toast.error("Caption cannot be empty.");
      return;
    }

    setSavingEdit(true);
    try {
      const payload: Record<string, unknown> = {
        scheduledAtUtc: nextUtc.toISOString(),
      };
      if (supportsTitle) {
        payload.title = editTitle.trim() || null;
      }
      if (cleanCaption) {
        payload.caption = cleanCaption;
      }
      const res = await fetch(`/api/jobs/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to reschedule post.");
        return;
      }
      const nextIso = nextUtc.toISOString();
      setLocalJobs((prev) =>
        prev
          .map((j) =>
            j.id === editTarget.id
              ? {
                  ...j,
                  scheduledAtUtc: nextIso,
                  ...(supportsTitle
                    ? {
                        rawTitle: editTitle.trim() || null,
                        title: editTitle.trim() || j.title,
                      }
                    : {}),
                  ...(cleanCaption ? { caption: cleanCaption } : {}),
                }
              : j
          )
          .sort((a, b) => a.scheduledAtUtc.localeCompare(b.scheduledAtUtc))
      );
      const nextDateKey = toJakartaDateKey(nextUtc);
      const nextDateObj = dateKeyToPickerDate(nextDateKey);
      setSelectedDate(nextDateObj);
      setMonth(nextDateObj);
      setEditTarget(null);
      toast.success(`Rescheduled to ${formatJakartaDateTime(nextIso)} WIB.`);
      router.refresh();
    } catch {
      toast.error("Network error while rescheduling post.");
    } finally {
      setSavingEdit(false);
    }
  }

  function jumpToToday() {
    const freshToday = dateKeyToPickerDate(toJakartaDateKey(new Date()));
    setSelectedDate(freshToday);
    setMonth(freshToday);
  }

  async function handleSyncStatus() {
    setSyncing(true);
    try {
      const res = await fetch("/api/queue/sync", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        checked?: number;
        updatedToPublished?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to sync calendar status.");
        return;
      }
      toast.success(
        data.updatedToPublished
          ? `Updated ${data.updatedToPublished} posts to Published.`
          : `Checked ${data.checked ?? 0} scheduled posts. Calendar is up to date.`
      );
      router.refresh();
    } catch {
      toast.error("Network error while syncing calendar status.");
    } finally {
      setSyncing(false);
    }
  }

  const composeHref = selectedKey ? `/compose?date=${selectedKey}` : "/compose";

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            Publishing calendar
          </h1>
          <p className="text-sm text-muted-foreground">
            Daily cross-platform publishing agenda in Asia/Jakarta (WIB).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            size="sm"
            variant="neutral"
            onClick={handleSyncStatus}
            disabled={syncing}
            className="cursor-pointer font-bold"
          >
            <RefreshCw
              className={syncing ? "size-4 animate-spin" : "size-4"}
              aria-hidden="true"
            />
            <span>{syncing ? "Syncing…" : "Sync status"}</span>
          </Button>
          <Button size="sm" nativeButton={false} render={<Link href={composeHref} />}>
            <Send className="size-4" aria-hidden="true" />
            <span>{selectedKey ? `Schedule ${selectedKey}` : "Batch compose"}</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {PLATFORM_FILTERS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPlatformFilter(p)}
            className={
              platformFilter === p
                ? "h-8 cursor-pointer rounded-base border-2 border-border bg-main px-3 text-xs font-bold text-main-foreground"
                : "h-8 cursor-pointer rounded-base border-2 border-border bg-secondary-background px-3 text-xs font-bold text-muted-foreground hover:text-foreground"
            }
          >
            {p === "ALL" ? "All platforms" : p.charAt(0) + p.slice(1).toLowerCase()}
          </button>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[auto_minmax(0,1fr)] items-start">
        <div className="flex max-w-full flex-col items-center xl:items-start gap-3">
          <div className="max-w-full overflow-x-auto">
            <Calendar
              mode="single"
              month={month}
              onMonthChange={setMonth}
              selected={selectedDate}
              onSelect={setSelectedDate}
              modifiers={{
                failed: failedDates,
                upcoming: upcomingDates,
                published: publishedDates,
              }}
              modifiersClassNames={{
                failed:
                  "[&>button:not([data-selected-single=true])]:bg-[var(--status-error-bg)] [&>button:not([data-selected-single=true])]:text-[var(--status-error-fg)] [&>button]:font-bold",
                upcoming:
                  "[&>button:not([data-selected-single=true])]:bg-[var(--status-info-bg)] [&>button:not([data-selected-single=true])]:text-[var(--status-info-fg)] [&>button]:font-bold",
                published:
                  "[&>button:not([data-selected-single=true])]:bg-accent [&>button]:font-bold [&>button]:underline [&>button]:decoration-2 [&>button]:underline-offset-2",
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 px-1 text-xs font-bold text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-3.5 rounded-[3px] border-2 border-border bg-[var(--status-info-bg)]"
                aria-hidden="true"
              />
              Upcoming ({upcomingDates.length})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-3.5 rounded-[3px] border-2 border-border bg-accent"
                aria-hidden="true"
              />
              Published ({publishedDates.length})
            </span>
            {failedDates.length > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-3.5 rounded-[3px] border-2 border-border bg-[var(--status-error-bg)]"
                  aria-hidden="true"
                />
                Failed ({failedDates.length})
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-3.5 rounded-[3px] border-2 border-border bg-main"
                aria-hidden="true"
              />
              Selected
            </span>
          </div>
        </div>

        <section className="neo-card min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border bg-main px-5 py-4 text-main-foreground">
            <h2 className="tabular-num text-base font-bold text-main-foreground">
              {selectedKey ? `Agenda for ${selectedKey}` : "All scheduled & published posts"}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {selectedKey !== initialTodayKey && (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  onClick={jumpToToday}
                  className="cursor-pointer font-bold"
                >
                  <span>Today</span>
                </Button>
              )}
              {selectedKey && (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  onClick={() => setSelectedDate(undefined)}
                  className="cursor-pointer font-bold"
                >
                  <CalendarDays className="size-3.5" aria-hidden="true" />
                  <span>All dates ({platformJobs.length})</span>
                </Button>
              )}
              <span className="tabular-num rounded-base border-2 border-border bg-secondary-background px-2 py-0.5 text-xs font-bold text-foreground">
                {dayJobs.length} job{dayJobs.length === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          {dayJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
              <p className="text-sm font-bold text-foreground">
                No posts scheduled for {selectedKey ?? "any date"}
              </p>
              <p className="max-w-[42ch] text-xs text-muted-foreground">
                {platformJobs.length > 0 && selectedKey
                  ? `You have ${platformJobs.length} ${platformJobs.length === 1 ? "post" : "posts"} across ${totalBusyDays} other ${totalBusyDays === 1 ? "date" : "dates"}.`
                  : "Queue imported videos in Batch compose to populate your WIB publishing calendar."}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {platformJobs.length > 0 && selectedKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="neutral"
                    onClick={() => setSelectedDate(undefined)}
                    className="cursor-pointer font-bold"
                  >
                    Show all posts ({platformJobs.length})
                  </Button>
                )}
                <Button size="sm" nativeButton={false} render={<Link href={composeHref} />}>
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>{selectedKey ? `Schedule for ${selectedKey}` : "Batch compose"}</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="divide-y-2 divide-border">
              {dayJobs.map((job) => {
                const isActiveQueue =
                  job.status !== "PUBLISHED" && job.status !== "FAILED";
                const canQuickReschedule =
                  job.status === "SCHEDULED" ||
                  job.status === "READY" ||
                  job.status === "RETRY_WAIT";
                const manageHref = isActiveQueue
                  ? "/queue"
                  : job.status === "FAILED"
                    ? "/history?status=FAILED"
                    : "/history";

                return (
                  <div
                    key={job.id}
                    className="row-interactive flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <PlatformBadge platform={job.platform} durationMs={job.durationMs} />
                        <PublishStatusBadge status={job.status} />
                      </div>
                      <Link
                        href={job.videoId ? `/analytics/${job.videoId}` : manageHref}
                        className="block text-sm font-bold text-foreground underline-offset-4 hover:underline"
                      >
                        {job.title}
                      </Link>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <span className="tabular-num font-mono text-xs font-bold text-foreground whitespace-nowrap">
                        {formatJakartaDateTime(job.scheduledAtUtc)}
                      </span>
                      {canQuickReschedule && (
                        <Button
                          type="button"
                          size="xs"
                          variant="neutral"
                          onClick={() => openQuickReschedule(job)}
                          className="cursor-pointer font-bold"
                        >
                          <Clock className="size-3" aria-hidden="true" />
                          <span>Reschedule</span>
                        </Button>
                      )}
                      {job.publishedUrl ? (
                        <a
                          href={job.publishedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                        >
                          <span>Open</span>
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <Link
                          href={manageHref}
                          className="text-xs font-bold text-foreground underline decoration-2 underline-offset-4 hover:opacity-75"
                        >
                          {isActiveQueue ? "Queue" : "History"}
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Quick Reschedule & Edit Dialog */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(o) => !o && !savingEdit && setEditTarget(null)}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Quick reschedule</DialogTitle>
            <DialogDescription>
              Update the WIB publish slot{editTarget ? ` for ${editTarget.title}` : ""} without leaving the calendar.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveQuickEdit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="cal-reschedule-wib" className="text-xs font-bold">
                Scheduled time (WIB)
              </Label>
              <Input
                id="cal-reschedule-wib"
                type="datetime-local"
                value={editWib}
                onChange={(e) => setEditWib(e.target.value)}
                required
              />
            </div>

            {editTarget && (editTarget.platform === "YOUTUBE" || editTarget.platform === "FACEBOOK") && (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <Label htmlFor="cal-edit-title" className="text-xs font-bold">
                    {editTarget.platform === "YOUTUBE" ? "YouTube title" : "Facebook title (optional)"}
                  </Label>
                  <span className="tabular-num font-mono text-xs text-muted-foreground">
                    {editTitle.length} / {editTarget.platform === "YOUTUBE" ? 100 : 255}
                  </span>
                </div>
                <Input
                  id="cal-edit-title"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                />
              </div>
            )}

            {editTarget && editTarget.caption !== undefined && (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <Label htmlFor="cal-edit-caption" className="text-xs font-bold">
                    Caption / description
                  </Label>
                  <span className="tabular-num font-mono text-xs text-muted-foreground">
                    {editCaption.length} / {editTarget.platform === "YOUTUBE" ? 5000 : 2200}
                  </span>
                </div>
                <Textarea
                  id="cal-edit-caption"
                  rows={4}
                  value={editCaption}
                  onChange={(e) => setEditCaption(e.target.value)}
                />
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="neutral"
                disabled={savingEdit}
                onClick={() => setEditTarget(null)}
                className="cursor-pointer"
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit || !editWib} className="cursor-pointer font-bold">
                {savingEdit ? "Saving…" : "Save schedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
