import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  type OAuthPopupConfig,
  renderOAuthPopupResponse,
  respondOAuthError,
} from "@/lib/oauth/shared";
import {
  exchangeTikTokAuthCode,
  fetchAuthenticatedTikTokUser,
  readTikTokOAuthModeFromCookie,
  TIKTOK_OAUTH_STATE_COOKIE,
  upsertTikTokConnectedAccount,
  verifyTikTokOAuthStateCookie,
} from "@/lib/oauth/tiktok";

export async function GET(request: Request) {
  const appUrl = getEnv().APP_URL;
  const popupCfg: OAuthPopupConfig = {
    appUrl,
    cookieName: TIKTOK_OAUTH_STATE_COOKIE,
    platform: "tiktok",
    title: "TikTok Connection",
    successText: "TikTok account connected. Closing window...",
    failureText: "Could not complete TikTok sign-in.",
  };

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(TIKTOK_OAUTH_STATE_COOKIE)?.value;
  const inferredMode = readTikTokOAuthModeFromCookie(stateCookie);

  const authed = await isAuthenticated();
  if (!authed) {
    return respondOAuthError(popupCfg, inferredMode, "Local portal session expired. Sign in again.");
  }

  const { searchParams } = new URL(request.url);
  const oauthError = searchParams.get("error");
  if (oauthError) {
    const desc = searchParams.get("error_description");
    return respondOAuthError(
      popupCfg,
      inferredMode,
      `TikTok OAuth cancelled or denied: ${desc || oauthError}`
    );
  }

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code) {
    return respondOAuthError(popupCfg, inferredMode, "Missing authorization code from TikTok.");
  }

  const check = verifyTikTokOAuthStateCookie(stateCookie, state);
  if (!check.ok) {
    return respondOAuthError(popupCfg, inferredMode, check.reason);
  }

  try {
    const tokens = await exchangeTikTokAuthCode(code, check.codeVerifier);
    const profile = await fetchAuthenticatedTikTokUser(
      tokens.access_token!,
      tokens.open_id!,
      tokens.scope
    );
    await upsertTikTokConnectedAccount(tokens, profile);

    if (check.mode === "popup") {
      return renderOAuthPopupResponse(popupCfg, { ok: true, channel: profile.displayName });
    }

    const successUrl = new URL("/accounts", appUrl);
    successUrl.searchParams.set("connected", "tiktok");
    successUrl.searchParams.set("channel", profile.displayName);
    const res = NextResponse.redirect(successUrl);
    res.cookies.delete(TIKTOK_OAUTH_STATE_COOKIE);
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to connect TikTok account.";
    return respondOAuthError(popupCfg, check.mode, message);
  }
}
