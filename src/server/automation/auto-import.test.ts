import assert from "node:assert/strict";
import test from "node:test";
import { selectStableProjectsToAutoImport } from "./auto-import";

test("selectStableProjectsToAutoImport picks only unimported projects whose MP4 has finished writing", () => {
  const nowMs = Date.parse("2026-11-25T13:00:00.000Z");

  const selected = selectStableProjectsToAutoImport(
    [
      {
        slug: "already-done",
        alreadyImported: true,
        videoSizeBytes: 50_000_000,
        videoMtimeMs: nowMs - 60_000,
      },
      {
        slug: "still-rendering",
        alreadyImported: false,
        videoSizeBytes: 12_000_000,
        videoMtimeMs: nowMs - 4_000,
      },
      {
        slug: "empty-file",
        alreadyImported: false,
        videoSizeBytes: 0,
        videoMtimeMs: nowMs - 60_000,
      },
      {
        slug: "ready-new-reel",
        alreadyImported: false,
        videoSizeBytes: 42_000_000,
        videoMtimeMs: nowMs - 25_000,
      },
    ],
    nowMs,
    15_000
  );

  assert.deepEqual(selected, ["ready-new-reel"]);
});
