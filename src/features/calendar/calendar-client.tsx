"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, RefreshCw, Send } from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { PublishStatusBadge } from "@/components/publish-status-badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { formatJakartaDateTime, utcToJakartaLocalInput } from "@/lib/time";

type CalendarJob = {
  id: string;
  platform: string;
  status: string;
  title: string;
  scheduledAtUtc: string;
};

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

export function CalendarClient({ jobs }: { jobs: CalendarJob[] }) {
  const router = useRouter();
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(() =>
    dateKeyToPickerDate(toJakartaDateKey(new Date()))
  );
  const [syncing, setSyncing] = useState(false);
  const selectedKey = selectedDate ? pickerDateToDateKey(selectedDate) : null;

  const dayJobs = useMemo(() => {
    if (!selectedKey) return jobs;
    return jobs.filter((j) => toJakartaDateKey(new Date(j.scheduledAtUtc)) === selectedKey);
  }, [jobs, selectedKey]);

  const busyDates = useMemo(() => {
    const keys = new Set(jobs.map((j) => toJakartaDateKey(new Date(j.scheduledAtUtc))));
    return Array.from(keys).map(dateKeyToPickerDate);
  }, [jobs]);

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
    } finally {
      setSyncing(false);
    }
  }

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
            <RefreshCw className="size-4" aria-hidden="true" />
            <span>{syncing ? "Syncing…" : "Sync YouTube status"}</span>
          </Button>
          <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
            <Send className="size-4" aria-hidden="true" />
            <span>Batch compose</span>
          </Button>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[auto_minmax(0,1fr)] items-start">
        <div className="flex max-w-full flex-col items-center xl:items-start gap-3">
          <div className="max-w-full overflow-x-auto">
            <Calendar
              mode="single"
              selected={selectedDate}
              onSelect={setSelectedDate}
              modifiers={{ scheduled: busyDates }}
              modifiersClassNames={{
                scheduled:
                  "[&>button:not([data-selected-single=true])]:bg-accent [&>button]:font-bold [&>button]:underline [&>button]:decoration-2 [&>button]:underline-offset-2",
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 px-1 text-xs font-bold text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-3.5 rounded-[3px] border-2 border-border bg-accent"
                aria-hidden="true"
              />
              Has posts ({busyDates.length} {busyDates.length === 1 ? "day" : "days"})
            </span>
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
            <div className="flex items-center gap-2">
              {selectedKey ? (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  onClick={() => setSelectedDate(undefined)}
                  className="cursor-pointer font-bold"
                >
                  <CalendarDays className="size-3.5" aria-hidden="true" />
                  <span>All dates ({jobs.length})</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="neutral"
                  onClick={() => setSelectedDate(dateKeyToPickerDate(toJakartaDateKey(new Date())))}
                  className="cursor-pointer font-bold"
                >
                  <span>Today</span>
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
                {jobs.length > 0 && selectedKey
                  ? `You have ${jobs.length} ${jobs.length === 1 ? "post" : "posts"} across ${busyDates.length} other ${busyDates.length === 1 ? "date" : "dates"}.`
                  : "Queue imported videos in Batch Compose to populate your WIB publishing calendar."}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {jobs.length > 0 && selectedKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="neutral"
                    onClick={() => setSelectedDate(undefined)}
                    className="cursor-pointer font-bold"
                  >
                    Show all posts ({jobs.length})
                  </Button>
                )}
                <Button size="sm" nativeButton={false} render={<Link href="/compose" />}>
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>Batch compose</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="divide-y-2 divide-border">
              {dayJobs.map((job) => (
                <div
                  key={job.id}
                  className="row-interactive flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <PlatformBadge platform={job.platform} />
                      <PublishStatusBadge status={job.status} />
                    </div>
                    <p className="text-sm font-bold text-foreground">{job.title}</p>
                  </div>
                  <span className="tabular-num font-mono text-xs font-bold text-foreground whitespace-nowrap">
                    {formatJakartaDateTime(job.scheduledAtUtc)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
