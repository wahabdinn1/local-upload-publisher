import assert from "node:assert/strict";
import test from "node:test";
import {
  appendMetadataChangelog,
  computeMetadataDiff,
  extractKitDraftForPlatform,
  readMetadataChangelog,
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
    caption: "Updated YT description\n#sains",
    tags: ["sains", "kesehatan"],
  });

  assert.deepEqual(extractKitDraftForPlatform(kitJson, "FACEBOOK"), {
    title: "New Catchy Title",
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
