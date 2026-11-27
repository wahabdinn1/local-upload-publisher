import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMetaAuthorizeUrl,
  createMetaOAuthStatePayload,
  parseMetaPagesResponse,
  verifyMetaOAuthStateCookie,
} from "./meta";

test("Meta OAuth CSRF state cookie verifies valid state, popup mode, and rejects mismatch", () => {
  const created = createMetaOAuthStatePayload("popup");
  const ok = verifyMetaOAuthStateCookie(created.cookieValue, created.state);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.mode, "popup");
  }

  const mismatch = verifyMetaOAuthStateCookie(created.cookieValue, "wrong-state");
  assert.equal(mismatch.ok, false);

  const tampered = verifyMetaOAuthStateCookie(`${created.cookieValue}x`, created.state);
  assert.equal(tampered.ok, false);
});

test("buildMetaAuthorizeUrl includes Facebook + Instagram publishing scopes and optional business_management", () => {
  const urlBase = new URL(
    buildMetaAuthorizeUrl({
      state: "test-state",
      includeBusinessScope: false,
      appId: "1234567890",
      redirectUri: "http://localhost:3000/api/oauth/meta/callback",
      graphVersion: "v22.0",
    })
  );
  assert.equal(urlBase.origin, "https://www.facebook.com");
  assert.equal(urlBase.pathname, "/v22.0/dialog/oauth");
  assert.equal(urlBase.searchParams.get("client_id"), "1234567890");
  assert.equal(urlBase.searchParams.get("state"), "test-state");
  const baseScopes = (urlBase.searchParams.get("scope") ?? "").split(",");
  assert.ok(baseScopes.includes("pages_show_list"));
  assert.ok(baseScopes.includes("pages_manage_posts"));
  assert.ok(baseScopes.includes("instagram_basic"));
  assert.ok(baseScopes.includes("instagram_content_publish"));
  assert.equal(baseScopes.includes("business_management"), false);

  const urlBiz = new URL(
    buildMetaAuthorizeUrl({
      state: "test-state",
      includeBusinessScope: true,
      appId: "1234567890",
      redirectUri: "http://localhost:3000/api/oauth/meta/callback",
      graphVersion: "v22.0",
    })
  );
  const bizScopes = (urlBiz.searchParams.get("scope") ?? "").split(",");
  assert.ok(bizScopes.includes("business_management"));
  assert.equal(bizScopes.includes("instagram_manage_insights"), false);

  const urlInsights = new URL(
    buildMetaAuthorizeUrl({
      state: "test-state",
      includeBusinessScope: true,
      includeInsightsScope: true,
      appId: "1234567890",
      redirectUri: "http://localhost:3000/api/oauth/meta/callback",
      graphVersion: "v22.0",
    })
  );
  const insightScopes = (urlInsights.searchParams.get("scope") ?? "").split(",");
  assert.ok(insightScopes.includes("instagram_manage_insights"));
  assert.equal(insightScopes.includes("instagram_manage_comments"), false);
  assert.equal(urlInsights.searchParams.get("auth_type"), "rerequest");

  const urlComments = new URL(
    buildMetaAuthorizeUrl({
      state: "test-state",
      includeBusinessScope: true,
      includeCommentsScope: true,
      appId: "1234567890",
      redirectUri: "http://localhost:3000/api/oauth/meta/callback",
      graphVersion: "v22.0",
    })
  );
  const commentScopes = (urlComments.searchParams.get("scope") ?? "").split(",");
  assert.ok(commentScopes.includes("pages_manage_engagement"));
  assert.ok(commentScopes.includes("instagram_manage_comments"));
  assert.equal(urlComments.searchParams.get("auth_type"), "rerequest");
});

test("parseMetaPagesResponse extracts Facebook Pages and linked Instagram Professional accounts", () => {
  const parsed = parseMetaPagesResponse({
    data: [
      {
        id: "page-1",
        name: "Hubz Studio Page",
        access_token: "EAA_PAGE_1",
        tasks: ["ANALYZE", "CREATE_CONTENT", "MANAGE"],
        instagram_business_account: {
          id: "ig-1",
          username: "hubzstudio",
          name: "Hubz Studio IG",
        },
      },
      {
        id: "page-2",
        name: "Read-Only Page",
        access_token: "EAA_PAGE_2",
        tasks: ["ANALYZE"],
      },
    ],
  });

  assert.equal(parsed.pages.length, 2);
  assert.equal(parsed.pages[0].canCreateContent, true);
  assert.equal(parsed.pages[0].instagram?.id, "ig-1");
  assert.equal(parsed.pages[0].instagram?.username, "hubzstudio");
  assert.equal(parsed.pages[1].canCreateContent, false);
  assert.equal(parsed.pages[1].instagram, null);
});
