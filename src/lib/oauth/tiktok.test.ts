import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTikTokAuthorizeUrl,
  buildTikTokUserInfoFields,
  createTikTokOAuthStatePayload,
  readTikTokOAuthModeFromCookie,
  verifyTikTokOAuthStateCookie,
} from "./tiktok";
import { computeTikTokChunkPlan, selectTikTokPrivacyLevel } from "../../server/platforms/tiktok";

test("TikTok OAuth state cookie signs PKCE verifier, validates mode, and rejects tampering", () => {
  const { state, codeVerifier, codeChallenge, cookieValue } =
    createTikTokOAuthStatePayload("popup");
  assert.equal(readTikTokOAuthModeFromCookie(cookieValue), "popup");
  assert.match(codeChallenge, /^[0-9a-f]{64}$/);

  const verified = verifyTikTokOAuthStateCookie(cookieValue, state);
  assert.deepEqual(verified, { ok: true, codeVerifier, mode: "popup" });

  const mismatch = verifyTikTokOAuthStateCookie(cookieValue, "wrong-state");
  assert.equal(mismatch.ok, false);

  const tampered = verifyTikTokOAuthStateCookie(`${cookieValue}x`, state);
  assert.equal(tampered.ok, false);
});

test("buildTikTokAuthorizeUrl encodes comma-separated scopes and S256 hex PKCE challenge", () => {
  const url = new URL(
    buildTikTokAuthorizeUrl({ state: "test-state-123", codeChallenge: "a".repeat(64) })
  );
  assert.equal(url.origin, "https://www.tiktok.com");
  assert.equal(url.pathname, "/v2/auth/authorize/");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(
    url.searchParams.get("scope"),
    "user.info.basic,user.info.profile,user.info.stats,video.upload,video.publish,video.list"
  );
  assert.equal(url.searchParams.get("state"), "test-state-123");
  assert.equal(url.searchParams.get("code_challenge"), "a".repeat(64));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");

  const uploadOnly = new URL(
    buildTikTokAuthorizeUrl({
      state: "test-state-456",
      codeChallenge: "b".repeat(64),
      includePublishScope: false,
      includeProfileStatsScopes: false,
      includeVideoListScope: false,
    })
  );
  assert.equal(uploadOnly.searchParams.get("scope"), "user.info.basic,video.upload");
});

test("buildTikTokUserInfoFields adapts requested user fields to granted scopes", () => {
  assert.deepEqual(buildTikTokUserInfoFields("user.info.basic video.upload"), [
    "open_id",
    "union_id",
    "display_name",
    "avatar_url",
  ]);
  const full = buildTikTokUserInfoFields("user.info.basic,user.info.profile,user.info.stats");
  assert.equal(full.includes("username"), true);
  assert.equal(full.includes("follower_count"), true);
  assert.equal(full.includes("video_count"), true);
});

test("selectTikTokPrivacyLevel falls back to SELF_ONLY when PUBLIC_TO_EVERYONE is unavailable (Sandbox)", () => {
  assert.equal(selectTikTokPrivacyLevel("PUBLIC", ["SELF_ONLY"]), "SELF_ONLY");
  assert.equal(
    selectTikTokPrivacyLevel("PUBLIC", ["PUBLIC_TO_EVERYONE", "SELF_ONLY"]),
    "PUBLIC_TO_EVERYONE"
  );
  assert.equal(selectTikTokPrivacyLevel("PRIVATE", ["PUBLIC_TO_EVERYONE", "SELF_ONLY"]), "SELF_ONLY");
});

test("computeTikTokChunkPlan handles single-chunk <= 64 MiB and multi-chunk > 64 MiB files", () => {
  const small = computeTikTokChunkPlan(3 * 1024 * 1024);
  assert.equal(small.totalChunkCount, 1);
  assert.equal(small.chunkSize, 3 * 1024 * 1024);
  assert.deepEqual(small.ranges, [{ start: 0, end: 3 * 1024 * 1024 - 1, length: 3 * 1024 * 1024 }]);

  const medium = computeTikTokChunkPlan(30 * 1024 * 1024);
  assert.equal(medium.totalChunkCount, 1);
  assert.equal(medium.chunkSize, 30 * 1024 * 1024);

  const largeBytes = 75 * 1024 * 1024;
  const large = computeTikTokChunkPlan(largeBytes);
  assert.equal(large.chunkSize, 10 * 1024 * 1024);
  assert.equal(large.totalChunkCount, 7);
  assert.equal(large.ranges.length, 7);
  assert.equal(large.ranges[0].start, 0);
  assert.equal(large.ranges[0].length, 10 * 1024 * 1024);
  // Last chunk absorbs trailing 5 MiB -> 15 MiB total
  assert.equal(large.ranges[6].start, 60 * 1024 * 1024);
  assert.equal(large.ranges[6].end, largeBytes - 1);
  assert.equal(large.ranges[6].length, 15 * 1024 * 1024);
});
