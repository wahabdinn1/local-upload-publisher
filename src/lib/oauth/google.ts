import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import {
  createSignedOAuthState,
  type OAuthFlowMode,
  readSignedOAuthMode,
  verifySignedOAuthState,
} from "./shared";

export type { OAuthFlowMode };

export const GOOGLE_OAUTH_STATE_COOKIE = "hubz_google_oauth_state";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const YOUTUBE_CHANNELS_URL =
  "https://www.googleapis.com/youtube/v3/channels?part=snippet,status&mine=true";

export const YOUTUBE_BASE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

export const YOUTUBE_CAPTION_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";

export function isGoogleOAuthConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.GOOGLE_CLIENT_ID.trim() && env.GOOGLE_CLIENT_SECRET.trim());
}

export function createOAuthStatePayload(mode: OAuthFlowMode = "redirect") {
  return createSignedOAuthState({
    namespace: "google-oauth",
    mode,
    pkce: { verifierBytes: 32, challengeEncoding: "base64url" },
  });
}

export function readOAuthModeFromCookie(cookieValue: string | undefined): OAuthFlowMode {
  return readSignedOAuthMode(cookieValue, true);
}

export function verifyOAuthStateCookie(
  cookieValue: string | undefined,
  returnedState: string | null
) {
  return verifySignedOAuthState({
    namespace: "google-oauth",
    providerLabel: "Google",
    cookieValue,
    returnedState,
    hasPkce: true,
  });
}

export function buildGoogleAuthorizeUrl(opts: {
  state: string;
  codeChallenge: string;
  includeCaptionsScope: boolean;
}): string {
  const env = getEnv();
  const scopes = opts.includeCaptionsScope
    ? [...YOUTUBE_BASE_SCOPES, YOUTUBE_CAPTION_SCOPE]
    : [...YOUTUBE_BASE_SCOPES];

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
  });

  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

type GoogleTokenResponse = {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

export async function exchangeGoogleAuthCode(
  code: string,
  codeVerifier: string
): Promise<GoogleTokenResponse> {
  const env = getEnv();
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: env.GOOGLE_REDIRECT_URI,
  });

  const res = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse;
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || `Google token exchange failed (HTTP ${res.status})`
    );
  }
  return data;
}

export type YouTubeChannelProfile = {
  channelId: string;
  title: string;
  customUrl: string | null;
  longUploadsStatus: string | null;
  isLinked: boolean;
};

export async function fetchAuthenticatedYouTubeChannel(
  accessToken: string
): Promise<YouTubeChannelProfile> {
  const res = await fetchWithTimeout(YOUTUBE_CHANNELS_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id?: string;
      snippet?: { title?: string; customUrl?: string };
      status?: { longUploadsStatus?: string; isLinked?: boolean };
    }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(
      data.error?.message || `Failed to read YouTube channel profile (HTTP ${res.status})`
    );
  }

  const channel = data.items?.[0];
  if (!channel?.id) {
    throw new Error(
      "No YouTube channel found on this Google account. Create a YouTube channel first, then reconnect."
    );
  }

  return {
    channelId: channel.id,
    title: channel.snippet?.title || "YouTube Channel",
    customUrl: channel.snippet?.customUrl ?? null,
    longUploadsStatus: channel.status?.longUploadsStatus ?? null,
    isLinked: Boolean(channel.status?.isLinked),
  };
}

export async function upsertGoogleConnectedAccount(
  tokens: GoogleTokenResponse,
  profile: YouTubeChannelProfile
) {
  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000)
    : null;
  const encryptedAccess = encryptSecret(tokens.access_token);
  const encryptedRefresh = tokens.refresh_token
    ? encryptSecret(tokens.refresh_token)
    : undefined;
  const capabilitiesJson = JSON.stringify({
    customUrl: profile.customUrl,
    longUploadsStatus: profile.longUploadsStatus,
    canSetCustomThumbnails:
      profile.longUploadsStatus === "allowed" || profile.longUploadsStatus === "eligible",
  });

  const existing = await prisma.connectedAccount.findUnique({
    where: {
      platform_platformAccountId: {
        platform: "YOUTUBE",
        platformAccountId: profile.channelId,
      },
    },
  });

  if (existing) {
    return prisma.connectedAccount.update({
      where: { id: existing.id },
      data: {
        displayName: profile.title,
        tokenCiphertext: encryptedAccess,
        ...(encryptedRefresh ? { refreshTokenCiphertext: encryptedRefresh } : {}),
        expiresAt,
        scopes: tokens.scope || existing.scopes,
        capabilitiesJson,
        status: "CONNECTED",
      },
    });
  }

  return prisma.connectedAccount.create({
    data: {
      platform: "YOUTUBE",
      platformAccountId: profile.channelId,
      displayName: profile.title,
      tokenCiphertext: encryptedAccess,
      refreshTokenCiphertext: encryptedRefresh ?? null,
      expiresAt,
      scopes: tokens.scope || YOUTUBE_BASE_SCOPES.join(" "),
      capabilitiesJson,
      status: "CONNECTED",
    },
  });
}

export async function getValidGoogleAccessToken(accountId: string): Promise<{
  accessToken: string;
  scopes: string[];
  capabilities: Record<string, unknown>;
}> {
  const account = await prisma.connectedAccount.findUnique({
    where: { id: accountId },
  });
  if (!account || account.platform !== "YOUTUBE") {
    throw new Error("Connected YouTube account not found.");
  }
  if (account.status === "DISCONNECTED") {
    throw new Error("YouTube account is disconnected. Reconnect it in Accounts.");
  }

  const scopes = account.scopes.split(/\s+/).filter(Boolean);
  const capabilities = safeJsonParse<Record<string, unknown>>(account.capabilitiesJson) ?? {};

  const nowPlusBuffer = Date.now() + 2 * 60 * 1000;
  if (account.expiresAt && account.expiresAt.getTime() > nowPlusBuffer) {
    return {
      accessToken: decryptSecret(account.tokenCiphertext),
      scopes,
      capabilities,
    };
  }

  if (!account.refreshTokenCiphertext) {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "REAUTH_REQUIRED" },
    });
    throw new Error(
      "YouTube access token expired and no refresh token is stored. Reconnect your channel in Accounts."
    );
  }

  const env = getEnv();
  const refreshToken = decryptSecret(account.refreshTokenCiphertext);
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse;

  if (!res.ok || !data.access_token) {
    if (data.error === "invalid_grant") {
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: { status: "REAUTH_REQUIRED" },
      });
      throw new Error(
        "Google refresh token expired or revoked (check that OAuth Consent Screen is set to In Production). Reconnect in Accounts."
      );
    }
    throw new Error(
      data.error_description || data.error || `Google token refresh failed (HTTP ${res.status})`
    );
  }

  const nextExpiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000)
    : null;

  await prisma.connectedAccount.update({
    where: { id: account.id },
    data: {
      tokenCiphertext: encryptSecret(data.access_token),
      expiresAt: nextExpiresAt,
      status: "CONNECTED",
    },
  });

  return {
    accessToken: data.access_token,
    scopes,
    capabilities,
  };
}

export async function revokeGoogleTokenBestEffort(tokenCiphertext: string | null) {
  if (!tokenCiphertext) return;
  try {
    const token = decryptSecret(tokenCiphertext);
    await fetchWithTimeout(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
  } catch {
    // Best-effort revocation; local disconnect always proceeds.
  }
}
