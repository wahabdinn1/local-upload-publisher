import assert from "node:assert/strict";
import test from "node:test";
import { isValidProjectSlug } from "../../features/hubz-importer/scanner";
import { resolveQueuedJobStatus, validateForPlatform } from "./validation";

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

test("Instagram Reels accepts 94.31s with >90s distribution warning and denies long-form (>180s)", () => {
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

  const atLimit = validateForPlatform({
    platform: "INSTAGRAM",
    durationMs: 180_000,
    width: 1080,
    height: 1920,
    caption: "Caption IG #KisahIslami",
    scheduledAt,
    now,
  });
  assert.equal(atLimit.some((i) => i.level === "error"), false);
  assert.equal(atLimit.some((i) => i.code === "IG_REELS_OVER_90S_DISTRIBUTION"), true);

  const longform = validateForPlatform({
    platform: "INSTAGRAM",
    durationMs: 310_000,
    width: 1920,
    height: 1080,
    caption: "Long-form video",
    scheduledAt,
    now,
  });
  assert.equal(
    longform.some((i) => i.level === "error" && i.code === "IG_LONGFORM_DENIED"),
    true
  );

  const tooShort = validateForPlatform({
    platform: "INSTAGRAM",
    durationMs: 2_000,
    width: 1080,
    height: 1920,
    caption: "Too short",
    scheduledAt,
    now,
  });
  assert.equal(
    tooShort.some((i) => i.level === "error" && i.code === "IG_REELS_DURATION"),
    true
  );
});

test("TikTok validates clean for INBOX_DRAFT, warns for ASSISTED, and rejects >2200 char caption", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const scheduledAt = new Date("2026-11-26T11:30:00Z");

  const inbox = validateForPlatform({
    platform: "TIKTOK",
    durationMs: 80_000,
    width: 1080,
    height: 1920,
    caption: "Kisah Nabi Musa AS membelah Laut Merah #kisahnabimusa",
    scheduledAt,
    now,
    platformOptions: { mode: "INBOX_DRAFT" },
  });
  assert.equal(inbox.length, 0);

  const direct = validateForPlatform({
    platform: "TIKTOK",
    durationMs: 80_000,
    width: 1080,
    height: 1920,
    caption: "Kisah Nabi Musa AS membelah Laut Merah #kisahnabimusa",
    scheduledAt,
    now,
    platformOptions: { mode: "DIRECT_POST" },
  });
  assert.equal(direct.length, 0);

  const assisted = validateForPlatform({
    platform: "TIKTOK",
    durationMs: 80_000,
    width: 1080,
    height: 1920,
    caption: "Kisah Nabi Musa AS",
    scheduledAt,
    now,
    platformOptions: { mode: "ASSISTED" },
  });
  assert.equal(assisted.some((i) => i.code === "TIKTOK_ASSISTED_WORKFLOW"), true);

  const tooLong = validateForPlatform({
    platform: "TIKTOK",
    durationMs: 80_000,
    width: 1080,
    height: 1920,
    caption: "a".repeat(2201),
    scheduledAt,
    now,
    platformOptions: { mode: "INBOX_DRAFT" },
  });
  assert.equal(tooLong.some((i) => i.level === "error" && i.code === "TIKTOK_CAPTION_TOO_LONG"), true);

  const longform = validateForPlatform({
    platform: "TIKTOK",
    durationMs: 310_000,
    width: 1920,
    height: 1080,
    caption: "Long-form video",
    scheduledAt,
    now,
    platformOptions: { mode: "DIRECT_POST" },
  });
  assert.equal(longform.some((i) => i.level === "error" && i.code === "TIKTOK_LONGFORM_DENIED"), true);
});

test("resolveQueuedJobStatus keeps Facebook 2m-10m slots as SCHEDULED to avoid premature live publish", () => {
  const nowMs = Date.parse("2026-11-25T10:00:00Z");

  assert.equal(
    resolveQueuedJobStatus({
      platform: "FACEBOOK",
      accountId: "fb-1",
      scheduledAt: new Date(nowMs + 5 * 60 * 1000),
      nowMs,
    }),
    "SCHEDULED"
  );
  assert.equal(
    resolveQueuedJobStatus({
      platform: "FACEBOOK",
      accountId: "fb-1",
      scheduledAt: new Date(nowMs + 15 * 60 * 1000),
      nowMs,
    }),
    "READY"
  );
  assert.equal(
    resolveQueuedJobStatus({
      platform: "FACEBOOK",
      accountId: "fb-1",
      scheduledAt: new Date(nowMs + 60 * 1000),
      nowMs,
    }),
    "READY"
  );
  assert.equal(
    resolveQueuedJobStatus({
      platform: "FACEBOOK",
      accountId: null,
      scheduledAt: new Date(nowMs + 15 * 60 * 1000),
      nowMs,
    }),
    "SCHEDULED"
  );
  assert.equal(
    resolveQueuedJobStatus({
      platform: "YOUTUBE",
      accountId: "yt-1",
      scheduledAt: new Date(nowMs + 5 * 60 * 1000),
      nowMs,
    }),
    "READY"
  );
  assert.equal(
    resolveQueuedJobStatus({
      platform: "TIKTOK",
      accountId: null,
      scheduledAt: new Date(nowMs + 60 * 1000),
      nowMs,
    }),
    "ACTION_REQUIRED"
  );
});

test("isValidProjectSlug blocks dot traversal and path separators", () => {
  assert.equal(isValidProjectSlug("ep06-demo_v1.2"), true);
  assert.equal(isValidProjectSlug("."), false);
  assert.equal(isValidProjectSlug(".."), false);
  assert.equal(isValidProjectSlug("../secret"), false);
  assert.equal(isValidProjectSlug("a/b"), false);
  assert.equal(isValidProjectSlug(""), false);
});
