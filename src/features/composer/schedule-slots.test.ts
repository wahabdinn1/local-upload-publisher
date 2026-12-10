import assert from "node:assert/strict";
import test from "node:test";
import { jakartaLocalInputToUtc, utcToJakartaLocalInput } from "@/lib/time";
import {
  computeBatchSlotDates,
  detectSlotCollisions,
  findNextOpenStartWib,
  resolvePresetStartWib,
  resolveTodayStartWib,
  SCHEDULE_PRESETS,
} from "./schedule-slots";

test("resolvePresetStartWib picks next valid WIB slot for daily and Wed/Sat presets", () => {
  // Monday 2026-12-07 19:00 WIB -> Daily 18:30 should pick Tuesday 2026-12-08T18:30
  const monEvening = jakartaLocalInputToUtc("2026-12-07T19:00");
  const dailyPreset = SCHEDULE_PRESETS.find((p) => p.id === "shorts_daily")!;
  assert.equal(resolvePresetStartWib(dailyPreset, monEvening), "2026-12-08T18:30");

  // Long-form Wed/Sat 18:30 from Monday -> Wednesday 2026-12-09T18:30
  const wedSatPreset = SCHEDULE_PRESETS.find((p) => p.id === "longform_wed_sat")!;
  assert.equal(resolvePresetStartWib(wedSatPreset, monEvening), "2026-12-09T18:30");
});

test("computeBatchSlotDates handles Wed/Sat cadence in Asia/Jakarta", () => {
  const baseUtc = jakartaLocalInputToUtc("2026-12-09T18:30"); // Wednesday
  const slots = computeBatchSlotDates({
    baseUtc,
    count: 3,
    intervalMinutes: 1440,
    cadenceDays: [3, 6],
  });
  assert.deepEqual(
    slots.map((d) => utcToJakartaLocalInput(d)),
    ["2026-12-09T18:30", "2026-12-12T18:30", "2026-12-16T18:30"]
  );
});

test("detectSlotCollisions and findNextOpenStartWib flag same-platform overlaps and shift cleanly", () => {
  const startWib = "2026-12-10T18:30";
  const slot1 = jakartaLocalInputToUtc(startWib);
  const occupied = [
    {
      jobId: "j-existing",
      platform: "YOUTUBE" as const,
      scheduledAtUtc: jakartaLocalInputToUtc("2026-12-10T18:45").toISOString(),
      displayTitle: "Existing Episode",
    },
  ];

  // 15 min diff on YOUTUBE -> collision; FACEBOOK on same time -> no collision
  const hits = detectSlotCollisions(
    [{ videoId: "v1", platforms: ["YOUTUBE", "FACEBOOK"], scheduledAtUtc: slot1 }],
    occupied,
    60
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].platform, "YOUTUBE");
  assert.equal(hits[0].diffMinutes, 15);

  const shifted = findNextOpenStartWib({
    startWib,
    plannedEntries: [{ videoId: "v1", platforms: ["YOUTUBE", "FACEBOOK"] }],
    intervalMinutes: 1440,
    cadenceDays: null,
    occupiedSlots: occupied,
  });
  assert.equal(shifted, "2026-12-11T18:30");
});

test("resolveTodayStartWib keeps today time when >=10m ahead and rounds up when already passed", () => {
  // Morning 10:00 WIB with current input tomorrow 18:30 -> picks today 18:30
  const morning = jakartaLocalInputToUtc("2026-12-10T10:00");
  assert.equal(resolveTodayStartWib("2026-12-11T18:30", morning), "2026-12-10T18:30");

  // Evening 18:24 WIB with 18:30 (<10m ahead) -> bumps to 18:40 WIB (+15m rounded to 5m)
  const nearSlot = jakartaLocalInputToUtc("2026-12-10T18:24");
  assert.equal(resolveTodayStartWib("2026-12-11T18:30", nearSlot), "2026-12-10T18:40");
});
