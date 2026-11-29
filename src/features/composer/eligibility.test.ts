import assert from "node:assert/strict";
import test from "node:test";
import {
  applyVariantToInstagramCaption,
  countEligibleJobs,
  partitionVideosByEligibility,
  resolvePlatformDraftCopy,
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
  assert.equal(countEligibleJobs(result.ready), 0);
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
