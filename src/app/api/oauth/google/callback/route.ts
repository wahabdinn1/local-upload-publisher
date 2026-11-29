import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  exchangeGoogleAuthCode,
  fetchAuthenticatedYouTubeChannel,
  GOOGLE_OAUTH_STATE_COOKIE,
  readOAuthModeFromCookie,
  upsertGoogleConnectedAccount,
  verifyOAuthStateCookie,
} from "@/lib/oauth/google";
import {
  type OAuthPopupConfig,
  renderOAuthPopupResponse,
  respondOAuthError,
} from "@/lib/oauth/shared";

export async function GET(request: Request) {
  const appUrl = getEnv().APP_URL;
  const popupCfg: OAuthPopupConfig = {
    appUrl,
    cookieName: GOOGLE_OAUTH_STATE_COOKIE,
    platform: "youtube",
    title: "YouTube Connection",
    successText: "YouTube channel connected. Closing window...",
    failureText: "Could not complete YouTube sign-in.",
  };

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;
  const inferredMode = readOAuthModeFromCookie(stateCookie);

  const authed = await isAuthenticated();
  if (!authed) {
    return respondOAuthError(popupCfg, inferredMode, "Local portal session expired. Sign in again.");
  }

  const { searchParams } = new URL(request.url);
  const oauthError = searchParams.get("error");
  if (oauthError) {
    return respondOAuthError(popupCfg, inferredMode, `Google OAuth cancelled or denied: ${oauthError}`);
  }

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code) {
    return respondOAuthError(popupCfg, inferredMode, "Missing authorization code from Google.");
  }

  const check = verifyOAuthStateCookie(stateCookie, state);
  if (!check.ok) {
    return respondOAuthError(popupCfg, inferredMode, check.reason);
  }

  try {
    const tokens = await exchangeGoogleAuthCode(code, check.codeVerifier);
    const channel = await fetchAuthenticatedYouTubeChannel(tokens.access_token);
    await upsertGoogleConnectedAccount(tokens, channel);

    if (check.mode === "popup") {
      return renderOAuthPopupResponse(popupCfg, { ok: true, channel: channel.title });
    }

    const successUrl = new URL("/accounts", appUrl);
    successUrl.searchParams.set("connected", "youtube");
    successUrl.searchParams.set("channel", channel.title);
    const res = NextResponse.redirect(successUrl);
    res.cookies.delete(GOOGLE_OAUTH_STATE_COOKIE);
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to connect YouTube channel.";
    return respondOAuthError(popupCfg, check.mode, message);
  }
}
