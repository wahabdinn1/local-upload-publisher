import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  exchangeMetaAuthCodeForLongLivedUserToken,
  fetchMetaGrantedScopes,
  fetchMetaPagesAndInstagram,
  META_OAUTH_STATE_COOKIE,
  readMetaOAuthModeFromCookie,
  upsertMetaConnectedAccounts,
  verifyMetaOAuthStateCookie,
} from "@/lib/oauth/meta";
import {
  type OAuthPopupConfig,
  renderOAuthPopupResponse,
  respondOAuthError,
} from "@/lib/oauth/shared";

export async function GET(request: Request) {
  const appUrl = getEnv().APP_URL;
  const popupCfg: OAuthPopupConfig = {
    appUrl,
    cookieName: META_OAUTH_STATE_COOKIE,
    platform: "meta",
    title: "Meta Connection",
    successText: "Facebook & Instagram connected. Closing window…",
    failureText: "Could not complete Meta sign-in.",
  };

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(META_OAUTH_STATE_COOKIE)?.value;
  const inferredMode = readMetaOAuthModeFromCookie(stateCookie);

  const authed = await isAuthenticated();
  if (!authed) {
    return respondOAuthError(popupCfg, inferredMode, "Local portal session expired. Sign in again.");
  }

  const { searchParams } = new URL(request.url);
  const oauthError =
    searchParams.get("error_description") ||
    searchParams.get("error_message") ||
    searchParams.get("error");
  if (oauthError) {
    return respondOAuthError(popupCfg, inferredMode, `Meta OAuth cancelled or denied: ${oauthError}`);
  }

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code) {
    return respondOAuthError(popupCfg, inferredMode, "Missing authorization code from Meta.");
  }

  const check = verifyMetaOAuthStateCookie(stateCookie, state);
  if (!check.ok) {
    return respondOAuthError(popupCfg, inferredMode, check.reason);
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
      return renderOAuthPopupResponse(popupCfg, {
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
    return respondOAuthError(popupCfg, check.mode, message);
  }
}
