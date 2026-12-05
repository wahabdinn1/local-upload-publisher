import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildFacebookStoryFfmpegArgs,
  FB_STORY_DEFAULT_DELAY_MS,
  publishFacebookVideoStory,
  shouldPostAutoFbStory,
} from "./fb-story";

test("shouldPostAutoFbStory enforces FACEBOOK + PUBLISHED + opt-in + 5m delay + idempotency", () => {
  const publishedAt = new Date("2026-12-03T10:00:00.000Z");
  const base = {
    platform: "FACEBOOK",
    status: "PUBLISHED",
    updatedAt: publishedAt,
    platformOptionsJson: JSON.stringify({ autoPostFbStory: true }),
  };

  // Too early (4m59s)
  assert.equal(
    shouldPostAutoFbStory(base, publishedAt.getTime() + FB_STORY_DEFAULT_DELAY_MS - 1000),
    false
  );
  // Ready at exact 5m
  assert.equal(
    shouldPostAutoFbStory(base, publishedAt.getTime() + FB_STORY_DEFAULT_DELAY_MS),
    true
  );
  // Wrong platform or not yet live
  assert.equal(
    shouldPostAutoFbStory({ ...base, platform: "INSTAGRAM" }, publishedAt.getTime() + 600_000),
    false
  );
  assert.equal(
    shouldPostAutoFbStory(
      { ...base, status: "PLATFORM_SCHEDULED" },
      publishedAt.getTime() + 600_000
    ),
    false
  );
  // Opt-out or already processed
  assert.equal(
    shouldPostAutoFbStory(
      { ...base, platformOptionsJson: JSON.stringify({ autoPostFbStory: false }) },
      publishedAt.getTime() + 600_000
    ),
    false
  );
  assert.equal(
    shouldPostAutoFbStory(
      {
        ...base,
        platformOptionsJson: JSON.stringify({ autoPostFbStory: true, fbStoryStatus: "POSTED" }),
      },
      publishedAt.getTime() + 600_000
    ),
    false
  );
});

test("buildFacebookStoryFfmpegArgs trims to 30s with yuv420p, +faststart, and audio fade-out", () => {
  const args = buildFacebookStoryFfmpegArgs("in.mp4", "out.mp4", 30);
  const tIdx = args.indexOf("-t");
  assert.equal(args[tIdx + 1], "30");
  assert.ok(args.includes("yuv420p"));
  assert.ok(args.includes("+faststart"));
  const afIdx = args.indexOf("-af");
  assert.equal(args[afIdx + 1], "afade=t=out:st=28.5:d=1.5");

  const landscapeArgs = buildFacebookStoryFfmpegArgs("wide.mp4", "out.mp4", 30, {
    isLandscape: true,
    startOffsetSec: 15,
  });
  const ssIdx = landscapeArgs.indexOf("-ss");
  assert.equal(landscapeArgs[ssIdx + 1], "15");
  const fcIdx = landscapeArgs.indexOf("-filter_complex");
  assert.ok(fcIdx > -1 && landscapeArgs[fcIdx + 1].includes("boxblur"));
  assert.ok(landscapeArgs.includes("[v]"));
});

test("publishFacebookVideoStory runs start -> rupload -> finish sequence", async () => {
  const tmpFile = path.join(os.tmpdir(), `hubz-fb-story-test-${Date.now()}.mp4`);
  fs.writeFileSync(tmpFile, Buffer.from("fake-story-video-bytes"));

  const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, method: init?.method, body: init?.body });

    if (url.includes("/video_stories") && typeof init?.body === "string" && init.body.includes('"start"')) {
      return new Response(
        JSON.stringify({
          video_id: "story_vid_123",
          upload_url: "https://rupload.facebook.com/video-upload/v22.0/story_vid_123",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("rupload.facebook.com")) {
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.includes("/video_stories") && typeof init?.body === "string" && init.body.includes('"finish"')) {
      return new Response(JSON.stringify({ success: true, post_id: "story_post_999" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("unexpected", { status: 500 });
  };

  try {
    const outcome = await publishFacebookVideoStory({
      pageId: "page_42",
      accessToken: "page_token",
      graphVersion: "v22.0",
      filePath: tmpFile,
      fileSizeBytes: fs.statSync(tmpFile).size,
      fetchImpl: mockFetch,
    });

    assert.equal(outcome.status, "POSTED");
    assert.equal(outcome.storyId, "story_post_999");
    assert.equal(calls.length, 3);
    assert.match(calls[0].url, /\/page_42\/video_stories$/);
    assert.match(calls[1].url, /rupload\.facebook\.com\/video-upload\/v22\.0\/story_vid_123$/);
    assert.match(calls[2].url, /\/page_42\/video_stories$/);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});
