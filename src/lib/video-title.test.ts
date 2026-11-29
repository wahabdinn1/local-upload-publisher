import test from "node:test";
import assert from "node:assert/strict";
import { resolveVideoDisplayTitle } from "./video-title";

test("resolveVideoDisplayTitle prefers human jobTitle, then metadataJson kit title, then slug", () => {
  assert.equal(
    resolveVideoDisplayTitle({
      jobTitle: "Kisah Nabi Daud AS vs Jalut",
      metadataJson: JSON.stringify({ titleVariants: ["Fallback Variant"] }),
      sourceProjectSlug: "ep08-nabi-daud-b6plus",
    }),
    "Kisah Nabi Daud AS vs Jalut"
  );

  assert.equal(
    resolveVideoDisplayTitle({
      jobTitle: "ep08-nabi-daud-b6plus",
      metadataJson: JSON.stringify({ titleVariants: ["Kisah Nabi Daud AS vs Jalut"] }),
      sourceProjectSlug: "ep08-nabi-daud-b6plus",
    }),
    "Kisah Nabi Daud AS vs Jalut"
  );

  assert.equal(
    resolveVideoDisplayTitle({
      jobTitle: "",
      metadataJson: JSON.stringify({ projectTitle: "What If All Humans Disappeared" }),
      sourceProjectSlug: "humans-disappear-a5",
    }),
    "What If All Humans Disappeared"
  );

  assert.equal(
    resolveVideoDisplayTitle({
      jobTitle: null,
      metadataJson: "{bad json",
      sourceProjectSlug: "raw-slug",
      originalName: "video.mp4",
    }),
    "raw-slug"
  );
});
