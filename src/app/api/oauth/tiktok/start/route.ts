import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  buildTikTokAuthorizeUrl,
  createTikTokOAuthStatePayload,
  isTikTokOAuthConfigured,
  TIKTOK_OAUTH_STATE_COOKIE,
} from "@/lib/oauth/tiktok";

export async function GET(request: Request) {
  const authed = await isAuthenticated();
  const appUrl = getEnv().APP_URL;
  if (!authed) {
    return NextResponse.redirect(new URL("/login", appUrl));
  }

  if (!isTikTokOAuthConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/accounts?error=TIKTOK_CLIENT_KEY+and+TIKTOK_CLIENT_SECRET+must+be+configured+in+.env",
        appUrl
      )
    );
  }

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode") === "popup" ? "popup" : "redirect";
  const includePublishScope = searchParams.get("publish") !== "0";
  const includeProfileStatsScopes = searchParams.get("profile") !== "0";
  const includeVideoListScope = searchParams.get("videoList") !== "0";

  const { state, codeChallenge, cookieValue } = createTikTokOAuthStatePayload(mode);
  const authUrl = buildTikTokAuthorizeUrl({
    state,
    codeChallenge,
    includePublishScope,
    includeProfileStatsScopes,
    includeVideoListScope,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(TIKTOK_OAUTH_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return response;
}
