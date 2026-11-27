export const DEFAULT_TIMEZONE = "Asia/Jakarta";

export function formatJakartaDateTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${formatted} WIB`;
}

/**
 * Converts a local datetime input string ("YYYY-MM-DDTHH:mm") interpreted in Asia/Jakarta (UTC+7)
 * into a UTC Date object.
 */
export function jakartaLocalInputToUtc(localInput: string): Date {
  // Asia/Jakarta is permanently UTC+07:00 (no DST)
  const normalized = localInput.length === 16 ? `${localInput}:00` : localInput;
  const parsed = new Date(`${normalized}+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid Jakarta datetime: ${localInput}`);
  }
  return parsed;
}

export function utcToJakartaLocalInput(date: Date): string {
  const jakartaMs = date.getTime() + 7 * 60 * 60 * 1000;
  const d = new Date(jakartaMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function formatDurationMs(durationMs: number | null | undefined): string {
  if (!durationMs || durationMs <= 0) return "--:--";
  const totalSec = Math.round(durationMs / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function isTimestampRecent(date: Date | null | undefined, windowMs = 30_000): boolean {
  if (!date) return false;
  return Date.now() - date.getTime() < windowMs;
}

/**
 * Returns the date a job should appear on in Calendar/History:
 * - If already PUBLISHED earlier than its original future scheduledAtUtc (e.g., manual publish on YouTube Studio),
 *   use the actual publish timestamp (updatedAt).
 * - Otherwise keep scheduledAtUtc.
 */
export function resolveEffectiveCalendarDate(job: {
  status: string;
  scheduledAtUtc: Date;
  updatedAt: Date;
}): Date {
  if (job.status === "PUBLISHED" && job.scheduledAtUtc.getTime() > job.updatedAt.getTime()) {
    return job.updatedAt;
  }
  return job.scheduledAtUtc;
}
