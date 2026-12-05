import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createOAuthStatePayload, verifyOAuthStateCookie } from "../../lib/oauth/google";
import { resolveEffectiveCalendarDate } from "../../lib/time";
import {
  classifyHttpErrorRetryable,
  computeNextRetryAt,
  isRetryablePlatformError,
  PlatformApiError,
} from "../publishing/retry";
import {
  addVideoToYouTubePlaylist,
  buildYouTubeRemoteUrl,
  buildYouTubeUploadMetadata,
  classifyYouTubeVideoRemoteStatus,
  extractYouTubePlaylistId,
  findRecentUploadedYouTubeVideo,
  parseGoogleRangeHeader,
  probeResumableUploadOffset,
  publishYouTubeVideoNow,
  sanitizeYouTubeTags,
  updateYouTubeVideoMetadata,
  uploadFileResumableChunks,
} from "./youtube";

test("buildYouTubeUploadMetadata sets private + publishAt for future native schedule", () => {
  const nowMs = Date.parse("2026-11-25T10:00:00.000Z");
  const scheduledAt = new Date("2026-11-26T11:30:00.000Z");

  const meta = buildYouTubeUploadMetadata(
    {
      title: "What If All Humans Disappeared Tomorrow?",
      caption: "From Day 1 blackouts to millions of years later. #Shorts",
      attributionText: "Music: Kevin MacLeod (CC BY 3.0)",
      scheduledAt,
      privacy: "PUBLIC",
      platformOptions: {
        tags: ["what if", "science facts", "shorts"],
        categoryId: "27",
        defaultLanguage: "en",
      },
    },
    nowMs
  );

  assert.equal(meta.isFutureSchedule, true);
  assert.equal(meta.status.privacyStatus, "private");
  assert.equal(meta.status.publishAt, "2026-11-26T11:30:00.000Z");
  assert.equal(meta.status.selfDeclaredMadeForKids, false);
  assert.ok(meta.snippet.description.includes("Kevin MacLeod (CC BY 3.0)"));
  assert.deepEqual(meta.snippet.tags, ["what if", "science facts", "shorts"]);
  assert.equal(meta.snippet.defaultLanguage, "en");
});

test("buildYouTubeUploadMetadata publishes immediately without publishAt and deduplicates attribution", () => {
  const nowMs = Date.parse("2026-11-25T10:00:00.000Z");
  const scheduledAt = new Date("2026-11-25T10:00:30.000Z");

  const meta = buildYouTubeUploadMetadata(
    {
      title: "A".repeat(120),
      caption: "Story caption\n\nMusic: CC BY 3.0",
      attributionText: "Music: CC BY 3.0",
      scheduledAt,
      privacy: "PUBLIC",
      platformOptions: {},
    },
    nowMs
  );

  assert.equal(meta.isFutureSchedule, false);
  assert.equal(meta.status.privacyStatus, "public");
  assert.equal(meta.status.publishAt, undefined);
  assert.equal(meta.snippet.title.length, 100);
  assert.equal(meta.snippet.description.split("CC BY 3.0").length - 1, 1);
});

test("sanitizeYouTubeTags enforces YouTube total character cap and strips angle brackets", () => {
  const manyTags = Array.from({ length: 40 }, (_, i) => `tag-number-${i}-with-extra-text`);
  const clean = sanitizeYouTubeTags(["<bad>", ...manyTags]);
  assert.equal(clean[0], "bad");
  const approxCost = clean.reduce((acc, t, idx) => acc + t.length + (idx > 0 ? 2 : 0), 0);
  assert.ok(approxCost <= 480);
});

test("retry classifier separates transient 429/503 from non-retryable quota/auth errors", () => {
  assert.equal(classifyHttpErrorRetryable(429), true);
  assert.equal(classifyHttpErrorRetryable(503), true);
  assert.equal(classifyHttpErrorRetryable(403, "quotaExceeded"), false);
  assert.equal(classifyHttpErrorRetryable(401, "invalid_grant"), false);

  const err = new PlatformApiError({
    message: "Rate limited",
    code: "RATE_LIMIT",
    httpStatus: 429,
    retryable: true,
    retryAfterSec: 45,
  });
  const classified = isRetryablePlatformError(err);
  assert.equal(classified.retryable, true);
  assert.equal(classified.retryAfterSec, 45);

  const nowMs = Date.parse("2026-11-25T10:00:00.000Z");
  const next = computeNextRetryAt(1, 45, nowMs, 0);
  assert.equal(next.getTime(), nowMs + 45_000);
});

test("Google OAuth CSRF state + PKCE cookie verifies valid state, popup mode, and rejects mismatch", () => {
  const payload = createOAuthStatePayload("popup");
  const valid = verifyOAuthStateCookie(payload.cookieValue, payload.state);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.codeVerifier, payload.codeVerifier);
    assert.equal(valid.mode, "popup");
  }

  const mismatched = verifyOAuthStateCookie(payload.cookieValue, "wrong-state");
  assert.equal(mismatched.ok, false);

  const tampered = verifyOAuthStateCookie(`${payload.cookieValue}x`, payload.state);
  assert.equal(tampered.ok, false);
});

test("parseGoogleRangeHeader returns next byte offset from 308 Range header", () => {
  assert.equal(parseGoogleRangeHeader("bytes=0-8388607"), 8388608);
  assert.equal(parseGoogleRangeHeader("bytes=0-0"), 1);
  assert.equal(parseGoogleRangeHeader(null), 0);
  assert.equal(parseGoogleRangeHeader("invalid"), 0);
});

test("isRetryablePlatformError unwraps fetch failed cause detail", () => {
  const cause = Object.assign(new Error("Connect Timeout Error"), {
    code: "UND_ERR_CONNECT_TIMEOUT",
  });
  const err = new TypeError("fetch failed", { cause });
  const res = isRetryablePlatformError(err);
  assert.equal(res.retryable, true);
  assert.equal(res.code, "NETWORK_TRANSIENT");
  assert.ok(res.message.includes("Connect Timeout Error"));
});

test("probeResumableUploadOffset handles 308 resume, 200 completed, and 410 expired", async () => {
  const resumeFetch = (async () =>
    new Response(null, {
      status: 308,
      headers: { Range: "bytes=0-524287" },
    })) as unknown as typeof fetch;
  const resumed = await probeResumableUploadOffset(
    "https://upload.example/session",
    1048576,
    "tok",
    resumeFetch
  );
  assert.deepEqual(resumed, { kind: "resume", nextOffset: 524288 });

  const doneFetch = (async () =>
    new Response(JSON.stringify({ id: "yt_done_123" }), { status: 200 })) as unknown as typeof fetch;
  const done = await probeResumableUploadOffset(
    "https://upload.example/session",
    1048576,
    "tok",
    doneFetch
  );
  assert.deepEqual(done, { kind: "completed", videoId: "yt_done_123" });

  const expiredFetch = (async () => new Response(null, { status: 410 })) as unknown as typeof fetch;
  const expired = await probeResumableUploadOffset(
    "https://upload.example/session",
    1048576,
    "tok",
    expiredFetch
  );
  assert.deepEqual(expired, { kind: "expired" });
});

test("uploadFileResumableChunks resumes from mid-file offset after disconnect without re-uploading chunk 1", async () => {
  const tmpFile = path.join(os.tmpdir(), `hubz-chunk-test-${Date.now()}.mp4`);
  const chunkSize = 256 * 1024;
  const totalBytes = chunkSize * 2 + 1024;
  fs.writeFileSync(tmpFile, Buffer.alloc(totalBytes, 0x61));

  try {
    const sentRanges: string[] = [];
    let attempt = 0;

    const flakyFetch = (async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const range = headers.get("content-range") ?? "";
      sentRanges.push(range);
      attempt += 1;

      if (attempt === 1) {
        // Chunk 1 accepted
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${chunkSize - 1}` },
        });
      }
      if (attempt === 2) {
        // Simulate internet disconnect on chunk 2
        throw new TypeError("fetch failed", { cause: new Error("ECONNRESET") });
      }
      if (attempt === 3) {
        // Reconnected chunk 2 accepted
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${chunkSize * 2 - 1}` },
        });
      }
      // Final chunk 3 completes upload
      return new Response(JSON.stringify({ id: "yt_resumed_999" }), { status: 200 });
    }) as unknown as typeof fetch;

    // First run fails mid-upload on chunk 2
    await assert.rejects(
      () =>
        uploadFileResumableChunks({
          filePath: tmpFile,
          totalBytes,
          uploadUrl: "https://upload.example/session",
          accessToken: "tok",
          chunkSizeBytes: chunkSize,
          startOffset: 0,
          fetchImpl: flakyFetch,
        }),
      /fetch failed/
    );

    // On reconnect, resume from chunkSize (skipping already-uploaded chunk 1)
    const videoId = await uploadFileResumableChunks({
      filePath: tmpFile,
      totalBytes,
      uploadUrl: "https://upload.example/session",
      accessToken: "tok",
      chunkSizeBytes: chunkSize,
      startOffset: chunkSize,
      fetchImpl: flakyFetch,
    });

    assert.equal(videoId, "yt_resumed_999");
    assert.deepEqual(sentRanges, [
      `bytes 0-${chunkSize - 1}/${totalBytes}`,
      `bytes ${chunkSize}-${chunkSize * 2 - 1}/${totalBytes}`,
      `bytes ${chunkSize}-${chunkSize * 2 - 1}/${totalBytes}`,
      `bytes ${chunkSize * 2}-${totalBytes - 1}/${totalBytes}`,
    ]);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test("findRecentUploadedYouTubeVideo detects already-uploaded video with matching title after job creation", async () => {
  const jobCreatedAt = new Date("2026-11-25T09:20:00.000Z");
  const mockFetch = (async (url: string) => {
    if (url.includes("/channels?")) {
      return new Response(
        JSON.stringify({
          items: [{ contentDetails: { relatedPlaylists: { uploads: "UU_TEST_123" } } }],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        items: [
          {
            snippet: {
              title: "Satu Kalimat Gadis Penjual Susu yang Membuat Khalifah Umar Menangis",
              publishedAt: "2026-11-25T09:30:35.000Z",
              resourceId: { videoId: "EXISTING_VID_1" },
            },
          },
          {
            snippet: {
              title: "Older video with same title",
              publishedAt: "2026-11-24T09:00:00.000Z",
              resourceId: { videoId: "OLD_VID_0" },
            },
          },
        ],
      }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

  const found = await findRecentUploadedYouTubeVideo({
    accessToken: "tok",
    expectedTitle: "Satu Kalimat Gadis Penjual Susu yang Membuat Khalifah Umar Menangis",
    createdAfter: jobCreatedAt,
    fetchImpl: mockFetch,
  });
  assert.equal(found, "EXISTING_VID_1");

  const notFound = await findRecentUploadedYouTubeVideo({
    accessToken: "tok",
    expectedTitle: "Older video with same title",
    createdAfter: jobCreatedAt,
    fetchImpl: mockFetch,
  });
  assert.equal(notFound, null);
});

test("classifyYouTubeVideoRemoteStatus detects manual publish on YouTube Studio vs still scheduled", () => {
  assert.equal(
    classifyYouTubeVideoRemoteStatus({ privacyStatus: "public" }),
    "PUBLISHED"
  );
  assert.equal(
    classifyYouTubeVideoRemoteStatus({ privacyStatus: "unlisted" }),
    "PUBLISHED"
  );
  assert.equal(
    classifyYouTubeVideoRemoteStatus({
      privacyStatus: "private",
      publishAt: "2026-11-27T08:49:27Z",
    }),
    "PLATFORM_SCHEDULED"
  );
  assert.equal(
    classifyYouTubeVideoRemoteStatus({ privacyStatus: "private" }),
    "PLATFORM_SCHEDULED"
  );
});

test("resolveEffectiveCalendarDate uses actual publish date for early-published jobs and scheduled date for upcoming jobs", () => {
  const scheduledFuture = new Date("2026-11-28T08:49:27.000Z");
  const publishedToday = new Date("2026-11-25T09:40:00.000Z");

  // Early manual publish -> should appear on actual publish date (Nov 25), not future schedule (Nov 28)
  const earlyPublished = resolveEffectiveCalendarDate({
    status: "PUBLISHED",
    scheduledAtUtc: scheduledFuture,
    updatedAt: publishedToday,
  });
  assert.equal(earlyPublished.toISOString(), publishedToday.toISOString());

  // Still scheduled -> stays on scheduled future date (Nov 28)
  const upcoming = resolveEffectiveCalendarDate({
    status: "PLATFORM_SCHEDULED",
    scheduledAtUtc: scheduledFuture,
    updatedAt: publishedToday,
  });
  assert.equal(upcoming.toISOString(), scheduledFuture.toISOString());

  // Published on/after its original scheduled time -> keeps scheduledAtUtc
  const onTimePublished = resolveEffectiveCalendarDate({
    status: "PUBLISHED",
    scheduledAtUtc: new Date("2026-11-25T08:49:27.000Z"),
    updatedAt: publishedToday,
  });
  assert.equal(onTimePublished.toISOString(), "2026-11-25T08:49:27.000Z");
});

test("publishYouTubeVideoNow sends PUT videos?part=status with privacyStatus=public", async () => {
  let capturedMethod = "";
  let capturedUrl = "";
  let capturedBody: Record<string, unknown> | null = null;

  const mockFetch: typeof fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedMethod = String(init?.method ?? "");
    capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: "yt-sched-1" }), { status: 200 });
  };

  await publishYouTubeVideoNow({
    videoId: "yt-sched-1",
    accessToken: "yt-tok",
    selfDeclaredMadeForKids: false,
    fetchImpl: mockFetch,
  });

  assert.equal(capturedMethod, "PUT");
  assert.ok(capturedUrl.includes("/youtube/v3/videos?part=status"));
  assert.deepEqual(capturedBody, {
    id: "yt-sched-1",
    status: {
      privacyStatus: "public",
      selfDeclaredMadeForKids: false,
    },
  });
});

test("buildYouTubeRemoteUrl uses watch?v= for long-form or landscape videos and /shorts/ for vertical short-form", () => {
  assert.equal(
    buildYouTubeRemoteUrl("abc123", { durationMs: 90_000, width: 1080, height: 1920 }),
    "https://youtube.com/shorts/abc123"
  );
  assert.equal(
    buildYouTubeRemoteUrl("long999", { durationMs: 320_000, width: 1080, height: 1920 }),
    "https://www.youtube.com/watch?v=long999"
  );
  assert.equal(
    buildYouTubeRemoteUrl("wide777", { durationMs: 120_000, width: 1920, height: 1080 }),
    "https://www.youtube.com/watch?v=wide777"
  );
});

test("extractYouTubePlaylistId parses raw IDs and playlist URLs and addVideoToYouTubePlaylist posts to playlistItems", async () => {
  assert.equal(extractYouTubePlaylistId("PL1234567890abcdef"), "PL1234567890abcdef");
  assert.equal(
    extractYouTubePlaylistId("https://www.youtube.com/playlist?list=PL_Season01_XYZ123"),
    "PL_Season01_XYZ123"
  );
  assert.equal(extractYouTubePlaylistId("short"), null);
  assert.equal(extractYouTubePlaylistId(""), null);

  let calledUrl = "";
  let calledBody: Record<string, unknown> | null = null;
  const note = await addVideoToYouTubePlaylist({
    videoId: "vid_42",
    playlistId: "PL1234567890abcdef",
    accessToken: "yt-tok",
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      calledBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "pli_1" }), { status: 200 });
    },
  });

  assert.equal(note, "Added to playlist PL1234567890abcdef");
  assert.ok(calledUrl.includes("/youtube/v3/playlistItems?part=snippet"));
  assert.deepEqual(calledBody, {
    snippet: {
      playlistId: "PL1234567890abcdef",
      resourceId: {
        kind: "youtube#video",
        videoId: "vid_42",
      },
    },
  });
});

test("updateYouTubeVideoMetadata preserves existing categoryId/tags/language when omitted and appends attributionText", async () => {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const mockFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    const method = String(init?.method ?? "GET");
    calls.push({ method, url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });

    if (method === "GET" && u.includes("part=snippet&id=yt_live_1")) {
      return new Response(
        JSON.stringify({
          items: [
            {
              snippet: {
                categoryId: "28",
                defaultLanguage: "id",
                tags: ["studio-tag-1", "studio-tag-2"],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (method === "PUT" && u.includes("part=snippet")) {
      return new Response(JSON.stringify({ id: "yt_live_1" }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };

  await updateYouTubeVideoMetadata({
    videoId: "yt_live_1",
    accessToken: "yt-tok",
    title: "Updated Long-Form Title",
    description: "Updated description with references",
    attributionText: "Music: Kevin MacLeod (CC BY 3.0)",
    fetchImpl: mockFetch,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, "PUT");
  assert.deepEqual(calls[1].body, {
    id: "yt_live_1",
    snippet: {
      title: "Updated Long-Form Title",
      description: "Updated description with references\n\nMusic: Kevin MacLeod (CC BY 3.0)",
      categoryId: "28",
      defaultLanguage: "id",
      tags: ["studio-tag-1", "studio-tag-2"],
    },
  });
});
