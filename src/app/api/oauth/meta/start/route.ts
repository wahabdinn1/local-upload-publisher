import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  buildMetaAuthorizeUrl,
  createMetaOAuthStatePayload,
  isMetaOAuthConfigured,
  META_OAUTH_STATE_COOKIE,
} from "@/lib/oauth/meta";

export async function GET(request: Request) {
  const authed = await isAuthenticated();
  const appUrl = getEnv().APP_URL;
  if (!authed) {
    return NextResponse.redirect(new URL("/login", appUrl));
  }

  if (!isMetaOAuthConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/accounts?error=META_APP_ID+and+META_APP_SECRET+must+be+configured+in+.env",
        appUrl
      )
    );
  }

  const { searchParams } = new URL(request.url);
  const includeBusinessScope = searchParams.get("business") === "1";
  const includeInsightsScope = searchParams.get("insights") === "1";
  const includeCommentsScope = searchParams.get("comments") === "1";
  const mode = searchParams.get("mode") === "popup" ? "popup" : "redirect";

  const { state, cookieValue } = createMetaOAuthStatePayload(mode);
  const authUrl = buildMetaAuthorizeUrl({
    state,
    includeBusinessScope,
    includeInsightsScope,
    includeCommentsScope,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(META_OAUTH_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return response;
}
