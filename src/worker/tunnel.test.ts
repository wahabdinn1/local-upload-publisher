import assert from "node:assert/strict";
import test from "node:test";
import { extractTryCloudflareUrl, parseByteRangeHeader } from "./tunnel";

test("extractTryCloudflareUrl extracts quick tunnel HTTPS URL from cloudflared stderr log", () => {
  const sample = `
2026-11-25T11:30:00Z INF +--------------------------------------------------------------------------------------------+
2026-11-25T11:30:00Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |
2026-11-25T11:30:00Z INF |  https://quiet-river-4821.trycloudflare.com                                              |
2026-11-25T11:30:00Z INF +--------------------------------------------------------------------------------------------+
`;
  assert.equal(
    extractTryCloudflareUrl(sample),
    "https://quiet-river-4821.trycloudflare.com"
  );
  assert.equal(extractTryCloudflareUrl("no tunnel url here"), null);
});

test("parseByteRangeHeader handles standard, open-ended, and invalid byte ranges", () => {
  assert.deepEqual(parseByteRangeHeader("bytes=0-1023", 10_000), { start: 0, end: 1023 });
  assert.deepEqual(parseByteRangeHeader("bytes=5000-", 10_000), { start: 5000, end: 9999 });
  assert.deepEqual(parseByteRangeHeader("bytes=9000-20000", 10_000), {
    start: 9000,
    end: 9999,
  });
  assert.equal(parseByteRangeHeader("bytes=12000-13000", 10_000), null);
  assert.equal(parseByteRangeHeader(undefined, 10_000), null);
});
