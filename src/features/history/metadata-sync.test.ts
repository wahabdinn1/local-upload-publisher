import assert from "node:assert/strict";
import test from "node:test";
import {
  appendMetadataChangelog,
  computeMetadataDiff,
  computeQueuedJobKitDiff,
  extractKitDraftForPlatform,
  extractQueuedKitDraftForPlatform,
  isKitDriftActionable,
  readMetadataChangelog,
  resolveKitExperimentLabels,
  type MetadataChangelogEntry,
} from "./metadata-sync";

test("extractKitDraftForPlatform extracts YouTube and Facebook drafts and ignores unsupported platforms", () => {
  const kitJson = JSON.stringify({
    projectTitle: "Project Fallback",
    titleVariants: ["New Catchy Title", "Variant 2"],
    youtubeCaption: "Updated YT description\n#sains",
    facebookCaption: "Updated FB description",
    youtubeTags: ["sains", "kesehatan"],
  });

  assert.deepEqual(extractKitDraftForPlatform(kitJson, "YOUTUBE"), {
    title: "New Catchy Title",
    titleVariants: ["New Catchy Title", "Variant 2"],
    caption: "Updated YT description\n#sains",
    tags: ["sains", "kesehatan"],
  });

  assert.deepEqual(extractKitDraftForPlatform(kitJson, "FACEBOOK"), {
    title: "New Catchy Title",
    titleVariants: ["New Catchy Title", "Variant 2"],
    caption: "Updated FB description",
    tags: [],
  });

  assert.equal(extractKitDraftForPlatform(kitJson, "INSTAGRAM"), null);
  assert.equal(extractKitDraftForPlatform(kitJson, "TIKTOK"), null);
});

test("computeMetadataDiff detects title, caption, and tags drift while ignoring CRLF whitespace", () => {
  const same = computeMetadataDiff(
    {
      title: "Live Title",
      caption: "Line 1\nLine 2",
      tags: ["Alpha", "Beta"],
    },
    {
      title: "Live Title ",
      caption: "Line 1\r\nLine 2\n",
      tags: ["alpha", "beta"],
    },
    "YOUTUBE"
  );
  assert.equal(same.hasChanges, false);
  assert.deepEqual(same.changedFields, []);

  const drifted = computeMetadataDiff(
    {
      title: "Old Live Title",
      caption: "Old description",
      tags: ["old"],
    },
    {
      title: "New Draft Title",
      caption: "New description",
      tags: ["old", "fresh"],
    },
    "YOUTUBE"
  );
  assert.equal(drifted.hasChanges, true);
  assert.deepEqual(drifted.changedFields, ["title", "caption", "tags"]);
  assert.equal(drifted.title.before, "Old Live Title");
  assert.equal(drifted.title.after, "New Draft Title");
});

test("computeMetadataDiff treats any matching kit titleVariant as up-to-date and preserves it on caption sync", () => {
  const variantMatch = computeMetadataDiff(
    {
      title: "Variant 2",
      caption: "Old description",
      tags: ["sains"],
    },
    {
      title: "Variant 1",
      titleVariants: ["Variant 1", "Variant 2", "Variant 3"],
      caption: "Updated description",
      tags: ["sains"],
    },
    "YOUTUBE"
  );
  assert.equal(variantMatch.hasChanges, true);
  assert.deepEqual(variantMatch.changedFields, ["caption"]);
  assert.equal(variantMatch.title.changed, false);
  assert.equal(variantMatch.title.after, "Variant 2");

  const exactVariantOnly = computeMetadataDiff(
    {
      title: "Variant 3",
      caption: "Updated description",
      tags: ["sains"],
    },
    {
      title: "Variant 1",
      titleVariants: ["Variant 1", "Variant 2", "Variant 3"],
      caption: "Updated description",
      tags: ["sains"],
    },
    "YOUTUBE"
  );
  assert.equal(exactVariantOnly.hasChanges, false);
  assert.deepEqual(exactVariantOnly.changedFields, []);
});

test("appendMetadataChangelog prepends newest entry, caps history length, and reads newest-first", () => {
  const entry1: MetadataChangelogEntry = {
    updatedAt: "2026-12-05T10:00:00.000Z",
    source: "manual",
    fields: ["title"],
    before: { title: "V1", caption: "Desc" },
    after: { title: "V2", caption: "Desc" },
  };
  const entry2: MetadataChangelogEntry = {
    updatedAt: "2026-12-05T11:00:00.000Z",
    source: "kit_sync",
    fields: ["caption", "tags"],
    before: { title: "V2", caption: "Desc", tags: ["a"] },
    after: { title: "V2", caption: "New Desc", tags: ["a", "b"] },
  };

  const list1 = appendMetadataChangelog({}, entry1, 2);
  const list2 = appendMetadataChangelog({ metadataChangelog: list1 }, entry2, 2);
  assert.equal(list2.length, 2);
  assert.equal(list2[0].source, "kit_sync");

  const parsed = readMetadataChangelog(JSON.stringify({ metadataChangelog: [entry1, entry2] }));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].updatedAt, "2026-12-05T11:00:00.000Z");
  assert.equal(parsed[1].updatedAt, "2026-12-05T10:00:00.000Z");
});

test("computeMetadataDiff applies YouTube 480-char tag cap so sanitized live tags do not loop as drift", () => {
  const longTags = Array.from({ length: 18 }, (_, i) => `jalan kaki tiga puluh menit tag ${i + 1}`);
  const kitJson = JSON.stringify({
    projectTitle: "Test",
    titleVariants: ["Test"],
    youtubeCaption: "Desc",
    youtubeTags: longTags,
  });
  const draft = extractKitDraftForPlatform(kitJson, "YOUTUBE")!;
  assert.ok(draft.tags.length < longTags.length);

  const diff = computeMetadataDiff(
    { title: "Test", caption: "Desc", tags: draft.tags },
    { title: "Test", caption: "Desc", tags: longTags },
    "YOUTUBE"
  );
  assert.equal(diff.hasChanges, false);
  assert.equal(diff.tags.changed, false);
});

test("isKitDriftActionable clears drift when live post was edited after latest kit update", () => {
  const diff = computeMetadataDiff(
    { title: "Test", caption: "Custom live caption", tags: [] },
    { title: "Test", caption: "Kit caption", tags: [] },
    "YOUTUBE"
  );
  assert.equal(diff.hasChanges, true);
  assert.equal(
    isKitDriftActionable(diff, {
      metadataUpdatedAtIso: "2026-12-09T05:08:00.000Z",
      kitUpdatedAtIso: "2026-12-09T04:54:00.000Z",
    }),
    false
  );
  assert.equal(
    isKitDriftActionable(diff, {
      metadataUpdatedAtIso: "2026-12-09T04:50:00.000Z",
      kitUpdatedAtIso: "2026-12-09T04:54:00.000Z",
    }),
    true
  );
});

test("resolveKitExperimentLabels matches titleVariants and thumbnailVariants labels", () => {
  const kitJson = JSON.stringify({
    titleVariants: ["Judul Bet A", "Judul Bet B", "Judul Bet C"],
    thumbnailVariants: [
      { label: "Bet A", file: "thumb-a.png", path: "videos/lf-01/thumb-a.png" },
      { label: "Bet B", file: "thumb-b.png", path: "videos/lf-01/thumb-b.png" },
    ],
  });

  assert.deepEqual(
    resolveKitExperimentLabels(kitJson, {
      title: "Judul Bet B",
      thumbnailPath: "videos/lf-01/thumb-b.png",
    }),
    { titleVariantLabel: "Variant 2", thumbnailVariantLabel: "Bet B" }
  );

  assert.deepEqual(
    resolveKitExperimentLabels(kitJson, {
      title: "Custom Title",
      thumbnailPath: "videos/lf-01/thumb-a.png",
    }),
    { titleVariantLabel: null, thumbnailVariantLabel: "Bet A" }
  );
});

test("extractQueuedKitDraftForPlatform and computeQueuedJobKitDiff support all 4 platforms including pinnedComment", () => {
  const kitJson = JSON.stringify({
    projectTitle: "Test Project",
    titleVariants: ["Title A", "Title B"],
    youtubeCaption: "YT caption",
    facebookCaption: "FB caption",
    instagramCaption: "IG caption updated",
    tiktokCaption: "TT caption updated",
    youtubeTags: ["tag1", "tag2"],
    pinnedComment: "New pinned comment",
  });

  const igDraft = extractQueuedKitDraftForPlatform(kitJson, "INSTAGRAM")!;
  assert.equal(igDraft.caption, "IG caption updated");
  assert.equal(igDraft.pinnedComment, "New pinned comment");

  const igDiff = computeQueuedJobKitDiff(
    {
      title: null,
      caption: "IG caption old",
      pinnedComment: "Old comment",
    },
    igDraft,
    "INSTAGRAM"
  );
  assert.equal(igDiff.hasChanges, true);
  assert.deepEqual(igDiff.changedFields, ["caption", "pinnedComment"]);

  const ttDraft = extractQueuedKitDraftForPlatform(kitJson, "TIKTOK")!;
  assert.equal(ttDraft.caption, "TT caption updated");
  const ttDiff = computeQueuedJobKitDiff(
    {
      title: null,
      caption: "TT caption updated",
      pinnedComment: "Ignored on TikTok",
    },
    ttDraft,
    "TIKTOK"
  );
  assert.equal(ttDiff.hasChanges, false);
});
