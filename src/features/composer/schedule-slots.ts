import { jakartaLocalInputToUtc, utcToJakartaLocalInput } from "@/lib/time";
import type { Platform } from "@/server/platforms/types";

export type OccupiedScheduleSlot = {
  jobId: string;
  platform: Platform;
  scheduledAtUtc: string;
  displayTitle: string;
};

export type SlotCollision = {
  videoId: string;
  platform: Platform;
  plannedUtcIso: string;
  existingTitle: string;
  existingUtcIso: string;
  diffMinutes: number;
};

export type SchedulePresetId = "shorts_daily" | "longform_wed_sat" | "weekly_sat";

export type SchedulePreset = {
  id: SchedulePresetId;
  label: string;
  hint: string;
  hourWib: number;
  minuteWib: number;
  intervalMinutes: number;
  cadenceDays: number[] | null; // 0=Sun..6=Sat in Asia/Jakarta
};

export const SCHEDULE_PRESETS: readonly SchedulePreset[] = [
  {
    id: "shorts_daily",
    label: "Shorts Daily · 18:30",
    hint: "Every day at 18:30 WIB",
    hourWib: 18,
    minuteWib: 30,
    intervalMinutes: 1440,
    cadenceDays: null,
  },
  {
    id: "longform_wed_sat",
    label: "Long-form · Wed/Sat 18:30",
    hint: "Every Wednesday & Saturday at 18:30 WIB",
    hourWib: 18,
    minuteWib: 30,
    intervalMinutes: 1440,
    cadenceDays: [3, 6],
  },
  {
    id: "weekly_sat",
    label: "Weekly · Sat 19:00",
    hint: "Every Saturday at 19:00 WIB",
    hourWib: 19,
    minuteWib: 0,
    intervalMinutes: 10080,
    cadenceDays: null,
  },
] as const;

function getJakartaDayOfWeek(utcDate: Date): number {
  const local = utcToJakartaLocalInput(utcDate); // YYYY-MM-DDTHH:mm
  const [y, m, d] = local.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDaysJakartaLocal(localInput: string, days: number): string {
  const [y, m, d] = localInput.slice(0, 10).split("-").map(Number);
  const timePart = localInput.slice(11, 16) || "18:30";
  const next = new Date(Date.UTC(y, m - 1, d + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}T${timePart}`;
}

export function resolvePresetStartWib(
  preset: SchedulePreset,
  now: Date = new Date()
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const todayKey = utcToJakartaLocalInput(now).slice(0, 10);
  const hhmm = `${pad(preset.hourWib)}:${pad(preset.minuteWib)}`;
  const minAheadMs = now.getTime() + 30 * 60 * 1000;

  const targetDays =
    preset.cadenceDays ?? (preset.id === "weekly_sat" ? [6] : null);

  for (let offset = 0; offset <= 14; offset++) {
    const candidateLocal = addDaysJakartaLocal(`${todayKey}T${hhmm}`, offset);
    const candidateUtc = jakartaLocalInputToUtc(candidateLocal);
    if (candidateUtc.getTime() < minAheadMs) continue;
    if (targetDays && !targetDays.includes(getJakartaDayOfWeek(candidateUtc))) {
      continue;
    }
    return candidateLocal;
  }
  return addDaysJakartaLocal(`${todayKey}T${hhmm}`, 1);
}

export function resolveTodayStartWib(
  currentStartWib: string,
  now: Date = new Date()
): string {
  const todayKey = utcToJakartaLocalInput(now).slice(0, 10);
  const timeMatch = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(currentStartWib);
  const timePart = timeMatch?.[1] ?? "18:30";
  const candidate = `${todayKey}T${timePart}`;
  const minAheadMs = now.getTime() + 10 * 60 * 1000;

  try {
    if (jakartaLocalInputToUtc(candidate).getTime() >= minAheadMs) {
      return candidate;
    }
  } catch {
    // fall through to now + 15m rounded
  }

  const targetMs = now.getTime() + 15 * 60 * 1000;
  const roundedMs = Math.ceil(targetMs / (5 * 60 * 1000)) * (5 * 60 * 1000);
  return utcToJakartaLocalInput(new Date(roundedMs));
}

export function computeBatchSlotDates(opts: {
  baseUtc: Date;
  count: number;
  intervalMinutes: number;
  cadenceDays?: number[] | null;
}): Date[] {
  const { baseUtc, count, intervalMinutes, cadenceDays } = opts;
  if (count <= 0) return [];
  if (!cadenceDays || cadenceDays.length === 0) {
    return Array.from(
      { length: count },
      (_, idx) => new Date(baseUtc.getTime() + idx * intervalMinutes * 60 * 1000)
    );
  }

  const allowed = new Set(cadenceDays);
  const baseLocal = utcToJakartaLocalInput(baseUtc);
  const slots: Date[] = [];
  let offsetDays = 0;
  while (slots.length < count && offsetDays <= count * 14 + 14) {
    const localCandidate = addDaysJakartaLocal(baseLocal, offsetDays);
    const utcCandidate = jakartaLocalInputToUtc(localCandidate);
    if (allowed.has(getJakartaDayOfWeek(utcCandidate))) {
      slots.push(utcCandidate);
    }
    offsetDays += 1;
  }
  return slots;
}

export function detectSlotCollisions(
  planned: Array<{ videoId: string; platforms: Platform[]; scheduledAtUtc: Date }>,
  occupiedSlots: OccupiedScheduleSlot[],
  windowMinutes = 60
): SlotCollision[] {
  if (planned.length === 0 || occupiedSlots.length === 0) return [];
  const windowMs = windowMinutes * 60 * 1000;
  const parsedOccupied = occupiedSlots
    .map((o) => ({ ...o, ms: Date.parse(o.scheduledAtUtc) }))
    .filter((o) => Number.isFinite(o.ms));

  const collisions: SlotCollision[] = [];
  for (const item of planned) {
    const plannedMs = item.scheduledAtUtc.getTime();
    for (const platform of item.platforms) {
      const hit = parsedOccupied.find(
        (o) => o.platform === platform && Math.abs(o.ms - plannedMs) <= windowMs
      );
      if (hit) {
        collisions.push({
          videoId: item.videoId,
          platform,
          plannedUtcIso: item.scheduledAtUtc.toISOString(),
          existingTitle: hit.displayTitle,
          existingUtcIso: hit.scheduledAtUtc,
          diffMinutes: Math.round(Math.abs(hit.ms - plannedMs) / 60000),
        });
      }
    }
  }
  return collisions;
}

export function findNextOpenStartWib(opts: {
  startWib: string;
  plannedEntries: Array<{ videoId: string; platforms: Platform[] }>;
  intervalMinutes: number;
  cadenceDays?: number[] | null;
  occupiedSlots: OccupiedScheduleSlot[];
  windowMinutes?: number;
  maxShiftDays?: number;
}): string | null {
  const {
    startWib,
    plannedEntries,
    intervalMinutes,
    cadenceDays,
    occupiedSlots,
    windowMinutes = 60,
    maxShiftDays = 30,
  } = opts;
  if (plannedEntries.length === 0) return null;

  for (let shift = 1; shift <= maxShiftDays; shift++) {
    const candidateStartWib = addDaysJakartaLocal(startWib, shift);
    let candidateBaseUtc: Date;
    try {
      candidateBaseUtc = jakartaLocalInputToUtc(candidateStartWib);
    } catch {
      return null;
    }
    if (cadenceDays && cadenceDays.length > 0) {
      if (!cadenceDays.includes(getJakartaDayOfWeek(candidateBaseUtc))) {
        continue;
      }
    }
    const slots = computeBatchSlotDates({
      baseUtc: candidateBaseUtc,
      count: plannedEntries.length,
      intervalMinutes,
      cadenceDays,
    });
    const collisions = detectSlotCollisions(
      plannedEntries.map((entry, idx) => ({
        videoId: entry.videoId,
        platforms: entry.platforms,
        scheduledAtUtc: slots[idx] ?? candidateBaseUtc,
      })),
      occupiedSlots,
      windowMinutes
    );
    if (collisions.length === 0) {
      return candidateStartWib;
    }
  }
  return null;
}
