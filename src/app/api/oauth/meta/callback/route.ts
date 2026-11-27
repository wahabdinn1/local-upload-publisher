import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import type { OAuthFlowMode } from "@/lib/oauth/google";
import {
  exchangeMetaAuthCodeForLongLivedUserToken,
  fetchMetaGrantedScopes,
  fetchMetaPagesAndInstagram,
  META_OAUTH_STATE_COOKIE,
  readMetaOAuthModeFromCookie,
  upsertMetaConnectedAccounts,
  verifyMetaOAuthStateCookie,
} from "@/lib/oauth/meta";

function renderPopupResult(
  appUrl: string,
  payload: {
    ok: boolean;
    channel?: string;
    facebookCount?: number;
    instagramCount?: number;
    error?: string;
  }
) {
  const targetOrigin = new URL(appUrl).origin;
  const serialized = JSON.stringify({
    type: "hubz-oauth-complete",
    platform: "meta",
    ...payload,
  }).replace(/</g, "\\u003c");
  const safeOrigin = JSON.stringify(targetOrigin).replace(/</g, "\\u003c");
  const fallbackHref = payload.ok
    ? `${targetOrigin}/accounts?connected=meta`
    : `${targetOrigin}/accounts`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Meta Connection</title>
  <style>
    body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #fbf4c4; color: #000; }
    .box { max-width: 360px; padding: 24px; background: #fff; border: 2px solid #000; border-radius: 5px; box-shadow: 4px 4px 0 #000; text-align: center; }
    a { display: inline-block; margin-top: 12px; padding: 8px 14px; background: #facc00; color: #000; border: 2px solid #000; border-radius: 5px; font-weight: 700; text-decoration: none; }
  </style>
</head>
<body>
  <div class="box">
    <p>${payload.ok ? "Facebook & Instagram connected. Closing window…" : "Could not complete Meta sign-in."}</p>
    <a href="${fallbackHref}">Return to Accounts</a>
  </div>
  <script>
    (function () {
      var data = ${serialized};
      var origin = ${safeOrigin};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, origin);
          window.close();
          return;
        }
      } catch (e) {}
      window.location.replace(${JSON.stringify(fallbackHref).replace(/</g, "\\u003c")});
    })();
  </script>
</body>
</html>`;

  const res = new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  res.cookies.delete(META_OAUTH_STATE_COOKIE);
  return res;
}

function respondError(appUrl: string, mode: OAuthFlowMode, message: string) {
  const cleanMsg = message.slice(0, 220);
  if (mode === "popup") {
    return renderPopupResult(appUrl, { ok: false, error: cleanMsg });
  }
  const url = new URL("/accounts", appUrl);
  url.searchParams.set("error", cleanMsg);
  const res = NextResponse.redirect(url);
  res.cookies.delete(META_OAUTH_STATE_COOKIE);
  return res;
}

export async function GET(request: Request) {
  const appUrl = getEnv().APP_URL;
  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(META_OAUTH_STATE_COOKIE)?.value;
  const inferredMode = readMetaOAuthModeFromCookie(stateCookie);

  const authed = await isAuthenticated();
  if (!authed) {
    return respondError(appUrl, inferredMode, "Local portal session expired. Sign in again.");
  }

  const { searchParams } = new URL(request.url);
  const oauthError =
    searchParams.get("error_description") ||
    searchParams.get("error_message") ||
    searchParams.get("error");
  if (oauthError) {
    return respondError(appUrl, inferredMode, `Meta OAuth cancelled or denied: ${oauthError}`);
  }

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code) {
    return respondError(appUrl, inferredMode, "Missing authorization code from Meta.");
  }

  const check = verifyMetaOAuthStateCookie(stateCookie, state);
  if (!check.ok) {
    return respondError(appUrl, inferredMode, check.reason);
  }

  try {
    const { userAccessToken } = await exchangeMetaAuthCodeForLongLivedUserToken(code);
    const [pages, grantedScopes] = await Promise.all([
      fetchMetaPagesAndInstagram(userAccessToken),
      fetchMetaGrantedScopes(userAccessToken),
    ]);
    const saved = await upsertMetaConnectedAccounts({
      pages,
      longLivedUserToken: userAccessToken,
      scopes: grantedScopes,
    });

    const summary = `${saved.facebookCount} FB Page${saved.facebookCount === 1 ? "" : "s"}, ${saved.instagramCount} IG account${saved.instagramCount === 1 ? "" : "s"} (${saved.summaryLabel})`;

    if (check.mode === "popup") {
      return renderPopupResult(appUrl, {
        ok: true,
        channel: summary,
        facebookCount: saved.facebookCount,
        instagramCount: saved.instagramCount,
      });
    }

    const successUrl = new URL("/accounts", appUrl);
    successUrl.searchParams.set("connected", "meta");
    successUrl.searchParams.set("channel", summary);
    const res = NextResponse.redirect(successUrl);
    res.cookies.delete(META_OAUTH_STATE_COOKIE);
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to connect Meta accounts.";
    return respondError(appUrl, check.mode, message);
  }
}
