import assert from "node:assert/strict";
import test from "node:test";
import {
  postFacebookFirstComment,
  postInstagramFirstComment,
  postYouTubeFirstComment,
  shouldPostAutoComment,
} from "./comments";

test("shouldPostAutoComment gates on PUBLISHED status, remotePostId, non-empty comment, opt-in flag, and unset commentStatus", () => {
  assert.equal(
    shouldPostAutoComment({
      platform: "YOUTUBE",
      status: "PUBLISHED",
      remotePostId: "yt-123",
      pinnedComment: "Apa pendapatmu? Tulis di bawah!",
      platformOptionsJson: JSON.stringify({ autoPostComment: true }),
    }),
    true
  );

  // Scheduled natively but not public yet -> must wait
  assert.equal(
    shouldPostAutoComment({
      platform: "YOUTUBE",
      status: "PLATFORM_SCHEDULED",
      remotePostId: "yt-123",
      pinnedComment: "Wait for publish",
      platformOptionsJson: JSON.stringify({ autoPostComment: true }),
    }),
    false
  );

  // Already posted -> idempotent skip
  assert.equal(
    shouldPostAutoComment({
      platform: "INSTAGRAM",
      status: "PUBLISHED",
      remotePostId: "ig-999",
      pinnedComment: "Hello",
      platformOptionsJson: JSON.stringify({
        autoPostComment: true,
        commentStatus: "POSTED",
      }),
    }),
    false
  );

  // Disabled or empty comment -> skip
  assert.equal(
    shouldPostAutoComment({
      platform: "FACEBOOK",
      status: "PUBLISHED",
      remotePostId: "fb-111",
      pinnedComment: "   ",
      platformOptionsJson: JSON.stringify({ autoPostComment: true }),
    }),
    false
  );
  assert.equal(
    shouldPostAutoComment({
      platform: "FACEBOOK",
      status: "PUBLISHED",
      remotePostId: "fb-111",
      pinnedComment: "Hello",
      platformOptionsJson: JSON.stringify({ autoPostComment: false }),
    }),
    false
  );
});

test("postYouTubeFirstComment posts top-level commentThread with force-ssl scope and skips cleanly without it", async () => {
  const skipped = await postYouTubeFirstComment({
    videoId: "abc123",
    text: "First comment!",
    accessToken: "tok",
    scopes: ["https://www.googleapis.com/auth/youtube.upload"],
  });
  assert.equal(skipped.status, "SKIPPED");

  let capturedUrl = "";
  let capturedBody: Record<string, unknown> | null = null;
  const fakeFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: "UgzComment123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const posted = await postYouTubeFirstComment({
    videoId: "abc123",
    text: "First comment!",
    accessToken: "yt-token",
    scopes: ["https://www.googleapis.com/auth/youtube.force-ssl"],
    fetchImpl: fakeFetch,
  });
  assert.equal(posted.status, "POSTED");
  assert.equal(posted.commentId, "UgzComment123");
  assert.ok(capturedUrl.includes("/youtube/v3/commentThreads?part=snippet"));
  assert.deepEqual(capturedBody, {
    snippet: {
      videoId: "abc123",
      topLevelComment: {
        snippet: { textOriginal: "First comment!" },
      },
    },
  });
});

test("postFacebookFirstComment and postInstagramFirstComment post message and downgrade missing permission to SKIPPED", async () => {
  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ id: "meta-comment-42" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  const fbOk = await postFacebookFirstComment({
    videoId: "fb-vid-1",
    text: "Diskusi di komentar ya!",
    accessToken: "fb-tok",
    graphVersion: "v22.0",
    fetchImpl: okFetch,
  });
  assert.equal(fbOk.status, "POSTED");
  assert.equal(fbOk.commentId, "meta-comment-42");

  const permDeniedFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        error: { code: 200, message: "(#200) Requires instagram_manage_comments permission" },
      }),
      { status: 403, headers: { "Content-Type": "application/json" } }
    );

  const igSkipped = await postInstagramFirstComment({
    mediaId: "ig-media-1",
    text: "Tulis pendapatmu!",
    accessToken: "ig-tok",
    graphVersion: "v22.0",
    fetchImpl: permDeniedFetch,
  });
  assert.equal(igSkipped.status, "SKIPPED");
  assert.ok(igSkipped.reason?.includes("instagram_manage_comments"));
});
