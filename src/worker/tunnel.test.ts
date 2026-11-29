import assert from "node:assert/strict";
import test from "node:test";
import {
  createSignedMediaHttpServer,
  extractTryCloudflareUrl,
  parseByteRangeHeader,
  probePublicTunnelHealth,
} from "./tunnel";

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

test("probePublicTunnelHealth returns true for 200 /health and false on 530 or DNS error", async () => {
  const okFetch: typeof fetch = async () => new Response("ok", { status: 200 });
  assert.equal(
    await probePublicTunnelHealth("https://demo.trycloudflare.com", { fetchImpl: okFetch }),
    true
  );

  const err530Fetch: typeof fetch = async () => new Response("error", { status: 530 });
  assert.equal(
    await probePublicTunnelHealth("https://dead.trycloudflare.com", { fetchImpl: err530Fetch }),
    false
  );

  const dnsFailFetch: typeof fetch = async () => {
    throw new TypeError("fetch failed (ENOTFOUND)");
  };
  assert.equal(
    await probePublicTunnelHealth("https://nxdomain.trycloudflare.com", {
      fetchImpl: dnsFailFetch,
    }),
    false
  );
});

test("createSignedMediaHttpServer handles /health, invalid signatures, and unknown routes without crashing", async () => {
  const server = createSignedMediaHttpServer(0);
  await new Promise<void>((resolve) => {
    if (server.listening) resolve();
    else server.once("listening", resolve);
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal(await health.text(), "ok");

    const forbidden = await fetch(`${base}/media/vid123?expires=9999999999&signature=bad`);
    assert.equal(forbidden.status, 403);

    const notFound = await fetch(`${base}/unknown/path`);
    assert.equal(notFound.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
