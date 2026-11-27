import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  buildGoogleAuthorizeUrl,
  createOAuthStatePayload,
  GOOGLE_OAUTH_STATE_COOKIE,
  isGoogleOAuthConfigured,
} from "@/lib/oauth/google";

export async function GET(request: Request) {
  const authed = await isAuthenticated();
  const appUrl = getEnv().APP_URL;
  if (!authed) {
    return NextResponse.redirect(new URL("/login", appUrl));
  }

  if (!isGoogleOAuthConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/accounts?error=GOOGLE_CLIENT_ID+and+GOOGLE_CLIENT_SECRET+must+be+configured+in+.env",
        appUrl
      )
    );
  }

  const { searchParams } = new URL(request.url);
  const includeCaptionsScope = searchParams.get("captions") === "1";
  const mode = searchParams.get("mode") === "popup" ? "popup" : "redirect";

  const { state, codeChallenge, cookieValue } = createOAuthStatePayload(mode);
  const authUrl = buildGoogleAuthorizeUrl({
    state,
    codeChallenge,
    includeCaptionsScope,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return response;
}
