import assert from "node:assert/strict";
import test from "node:test";
import { validateForPlatform } from "./validation";

test("Facebook Reels strictly rejects videos longer than 90s and suggests Page Video fallback", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const scheduledAt = new Date("2026-11-26T11:30:00Z");

  const over90 = validateForPlatform({
    platform: "FACEBOOK",
    durationMs: 94_310,
    width: 1080,
    height: 1920,
    caption: "Test caption",
    scheduledAt,
    now,
    platformOptions: { postMode: "REELS" },
  });
  assert.equal(over90.some((i) => i.level === "error" && i.code === "FB_REELS_DURATION_90S"), true);
  assert.equal(over90[0]?.suggestedAction, "FALLBACK_PAGE_VIDEO");

  const fallbackVideo = validateForPlatform({
    platform: "FACEBOOK",
    durationMs: 94_310,
    width: 1080,
    height: 1920,
    caption: "Test caption",
    scheduledAt,
    now,
    platformOptions: { postMode: "VIDEO" },
  });
  assert.equal(fallbackVideo.some((i) => i.level === "error"), false);

  const under90 = validateForPlatform({
    platform: "FACEBOOK",
    durationMs: 85_200,
    width: 1080,
    height: 1920,
    caption: "Test caption",
    scheduledAt,
    now,
    platformOptions: { postMode: "REELS" },
  });
  assert.equal(under90.some((i) => i.level === "error"), false);
});

test("YouTube Shorts accepts 94.31s video (up to 180s) and validates title", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const scheduledAt = new Date("2026-11-26T11:30:00Z");

  const valid = validateForPlatform({
    platform: "YOUTUBE",
    durationMs: 94_310,
    width: 1080,
    height: 1920,
    title: "Unta Raksasa atau Parit Api?",
    caption: "Deskripsi singkat #Shorts",
    scheduledAt,
    now,
  });
  assert.equal(valid.length, 0);
});

test("Instagram Reels accepts 94.31s with >90s distribution warning and no error", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const scheduledAt = new Date("2026-11-26T11:30:00Z");

  const issues = validateForPlatform({
    platform: "INSTAGRAM",
    durationMs: 94_310,
    width: 1080,
    height: 1920,
    caption: "Caption IG #KisahIslami",
    scheduledAt,
    now,
  });
  assert.equal(issues.some((i) => i.level === "error"), false);
  assert.equal(issues.some((i) => i.code === "IG_REELS_OVER_90S_DISTRIBUTION"), true);
});
