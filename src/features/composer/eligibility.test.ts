import assert from "node:assert/strict";
import test from "node:test";
import {
  applyVariantToInstagramCaption,
  canAnyVideoUsePlatform,
  countEligibleJobs,
  partitionVideosByEligibility,
  prunePlatformsForSelection,
  resolvePlatformDraftCopy,
  syncPlatformsForSelection,
} from "./eligibility";

const sampleVideos = [
  { id: "v1", publishedPlatforms: ["YOUTUBE"] },
  { id: "v2", publishedPlatforms: ["YOUTUBE", "INSTAGRAM"] },
  { id: "v3", publishedPlatforms: [] },
];

test("partitionVideosByEligibility moves videos published on all selected channels to completed", () => {
  const result = partitionVideosByEligibility(sampleVideos, ["YOUTUBE"]);
  assert.deepEqual(
    result.ready.map((r) => r.video.id),
    ["v3"]
  );
  assert.deepEqual(
    result.completed.map((c) => c.video.id),
    ["v1", "v2"]
  );
  assert.equal(countEligibleJobs(result.ready), 1);
});

test("partitionVideosByEligibility keeps partially-published videos in ready and auto-skips already-published channels", () => {
  const result = partitionVideosByEligibility(sampleVideos, ["YOUTUBE", "INSTAGRAM"]);
  assert.deepEqual(
    result.ready.map((r) => r.video.id),
    ["v1", "v3"]
  );
  assert.deepEqual(result.ready[0].pendingPlatforms, ["INSTAGRAM"]);
  assert.deepEqual(result.ready[0].skippedPlatforms, ["YOUTUBE"]);
  assert.deepEqual(result.ready[1].pendingPlatforms, ["YOUTUBE", "INSTAGRAM"]);
  assert.deepEqual(
    result.completed.map((c) => c.video.id),
    ["v2"]
  );
  // v1 -> 1 job (IG), v3 -> 2 jobs (YT + IG) = 3 total jobs
  assert.equal(countEligibleJobs(result.ready), 3);
});

test("partitionVideosByEligibility handles empty platform selection without hiding videos", () => {
  const result = partitionVideosByEligibility(sampleVideos, []);
  assert.equal(result.ready.length, 3);
  assert.equal(result.completed.length, 0);
  assert.equal(result.ineligible.length, 0);
  assert.equal(countEligibleJobs(result.ready), 0);
});

test("partitionVideosByEligibility auto-skips Instagram and TikTok for long-form (>180s) and separates short-form-only channels into ineligible", () => {
  const mixed = [
    { id: "short", publishedPlatforms: [], durationMs: 90_000 },
    { id: "long", publishedPlatforms: [], durationMs: 320_000 },
  ];

  const multi = partitionVideosByEligibility(mixed, ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"]);
  assert.equal(multi.ready.length, 2);
  assert.equal(multi.ineligible.length, 0);
  assert.deepEqual(multi.ready[0].pendingPlatforms, ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"]);
  assert.deepEqual(multi.ready[0].deniedPlatforms, []);
  assert.deepEqual(multi.ready[1].pendingPlatforms, ["YOUTUBE", "FACEBOOK"]);
  assert.deepEqual(multi.ready[1].deniedPlatforms, ["INSTAGRAM", "TIKTOK"]);
  assert.equal(countEligibleJobs(multi.ready), 6);

  const shortOnly = partitionVideosByEligibility(mixed, ["INSTAGRAM", "TIKTOK"]);
  assert.deepEqual(
    shortOnly.ready.map((r) => r.video.id),
    ["short"]
  );
  assert.equal(shortOnly.completed.length, 0);
  assert.deepEqual(
    shortOnly.ineligible.map((i) => i.video.id),
    ["long"]
  );
  assert.deepEqual(shortOnly.ineligible[0].deniedPlatforms, ["INSTAGRAM", "TIKTOK"]);
});

test("resolvePlatformDraftCopy routes distinct titles, captions, and hashtags per platform", () => {
  const draft = {
    youtubeTitle: "YT Custom Title",
    facebookTitle: "FB Custom Title",
    youtubeCaption: "YT Description",
    facebookCaption: "FB Reels Caption",
    instagramCaption: "IG Reels Caption",
    tiktokCaption: "TT Search Caption",
  };
  const kit = {
    youtubeHashtags: ["#Shorts", "#YT"],
    facebookHashtags: ["#FBReels"],
    instagramHashtags: ["#IGReels"],
    tiktokHashtags: ["#tiktokniche", "#kisahnabi"],
    socialHashtags: ["#Legacy"],
  };

  assert.deepEqual(resolvePlatformDraftCopy(draft, kit, "YOUTUBE"), {
    title: "YT Custom Title",
    caption: "YT Description",
    hashtags: "#Shorts #YT",
  });
  assert.deepEqual(resolvePlatformDraftCopy(draft, kit, "FACEBOOK"), {
    title: "FB Custom Title",
    caption: "FB Reels Caption",
    hashtags: "#FBReels",
  });
  assert.deepEqual(resolvePlatformDraftCopy(draft, kit, "INSTAGRAM"), {
    title: null,
    caption: "IG Reels Caption",
    hashtags: "#IGReels",
  });
  assert.deepEqual(resolvePlatformDraftCopy(draft, kit, "TIKTOK"), {
    title: null,
    caption: "TT Search Caption",
    hashtags: "#tiktokniche #kisahnabi",
  });

  const legacyKit = {
    youtubeHashtags: ["#Shorts"],
    facebookHashtags: [],
    instagramHashtags: [],
    tiktokHashtags: [],
    socialHashtags: ["#SharedTag"],
  };
  assert.equal(resolvePlatformDraftCopy(draft, legacyKit, "FACEBOOK").hashtags, "#SharedTag");
  assert.equal(resolvePlatformDraftCopy(draft, legacyKit, "INSTAGRAM").hashtags, "#SharedTag");
  assert.equal(resolvePlatformDraftCopy(draft, legacyKit, "TIKTOK").hashtags, "#SharedTag");
});

test("applyVariantToInstagramCaption prepends once and replaces when switching variants", () => {
  const variants = ["Variant Satu", "Variant Dua"];
  const first = applyVariantToInstagramCaption("Isi caption IG.", "Variant Satu", variants);
  assert.equal(first, "Variant Satu\n\nIsi caption IG.");
  const switched = applyVariantToInstagramCaption(first, "Variant Dua", variants);
  assert.equal(switched, "Variant Dua\n\nIsi caption IG.");
});

test("prunePlatformsForSelection unchecks Instagram and TikTok for long-form-only batches", () => {
  const all = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] as const;
  const longOnly = [{ id: "lf-1", publishedPlatforms: [], durationMs: 360_000 }];

  assert.deepEqual(prunePlatformsForSelection([...all], longOnly), ["YOUTUBE", "FACEBOOK"]);
  assert.equal(canAnyVideoUsePlatform(longOnly, "INSTAGRAM"), false);
  assert.equal(canAnyVideoUsePlatform(longOnly, "TIKTOK"), false);
  assert.equal(canAnyVideoUsePlatform(longOnly, "YOUTUBE"), true);

  const publishedShortPlusLong = [
    { id: "sh-1", publishedPlatforms: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"], durationMs: 60_000 },
    { id: "lf-1", publishedPlatforms: [], durationMs: 360_000 },
  ];
  assert.deepEqual(prunePlatformsForSelection([...all], publishedShortPlusLong), [
    "YOUTUBE",
    "FACEBOOK",
  ]);

  const mixedPending = [
    { id: "sh-1", publishedPlatforms: ["YOUTUBE", "FACEBOOK"], durationMs: 60_000 },
    { id: "lf-1", publishedPlatforms: [], durationMs: 360_000 },
  ];
  assert.deepEqual(prunePlatformsForSelection([...all], mixedPending), [
    "YOUTUBE",
    "FACEBOOK",
    "INSTAGRAM",
    "TIKTOK",
  ]);
});

test("syncPlatformsForSelection auto-prunes IG/TT on long-form and restores them when a short video is added", () => {
  const longVideo = { id: "lf-1", publishedPlatforms: [], durationMs: 360_000 };
  const shortVideo = { id: "sh-1", publishedPlatforms: [], durationMs: 60_000 };

  // Step 1: Select only long video -> IG & TT auto-pruned
  const step1 = syncPlatformsForSelection({
    selectedPlatforms: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"],
    autoPrunedPlatforms: [],
    selectedVideos: [longVideo],
  });
  assert.deepEqual(step1.selectedPlatforms, ["YOUTUBE", "FACEBOOK"]);
  assert.deepEqual(step1.autoPrunedPlatforms, ["INSTAGRAM", "TIKTOK"]);
  assert.deepEqual(step1.restoredPlatforms, []);

  // Step 2: Add short video to same batch -> IG & TT auto-restored
  const step2 = syncPlatformsForSelection({
    selectedPlatforms: step1.selectedPlatforms,
    autoPrunedPlatforms: step1.autoPrunedPlatforms,
    selectedVideos: [longVideo, shortVideo],
  });
  assert.deepEqual(step2.selectedPlatforms, ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"]);
  assert.deepEqual(step2.autoPrunedPlatforms, []);
  assert.deepEqual(step2.restoredPlatforms, ["INSTAGRAM", "TIKTOK"]);

  // Step 3: If user manually unchecked TikTok (not in autoPrunedPlatforms), adding a short does not re-check it
  const step3 = syncPlatformsForSelection({
    selectedPlatforms: ["YOUTUBE", "FACEBOOK"],
    autoPrunedPlatforms: ["INSTAGRAM"],
    selectedVideos: [longVideo, shortVideo],
  });
  assert.deepEqual(step3.selectedPlatforms, ["YOUTUBE", "FACEBOOK", "INSTAGRAM"]);
  assert.deepEqual(step3.restoredPlatforms, ["INSTAGRAM"]);
});
