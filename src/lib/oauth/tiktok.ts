import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  createSignedOAuthState,
  type OAuthFlowMode,
  readSignedOAuthMode,
  verifySignedOAuthState,
} from "./shared";

export type TikTokOAuthFlowMode = OAuthFlowMode;

export const TIKTOK_OAUTH_STATE_COOKIE = "hubz_tiktok_oauth_state";

const TIKTOK_AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const TIKTOK_REVOKE_URL = "https://open.tiktokapis.com/v2/oauth/revoke/";
const TIKTOK_USER_INFO_BASE_URL = "https://open.tiktokapis.com/v2/user/info/";

export const TIKTOK_BASE_SCOPES = ["user.info.basic", "video.upload"] as const;
export const TIKTOK_PUBLISH_SCOPE = "video.publish";
export const TIKTOK_PROFILE_SCOPE = "user.info.profile";
export const TIKTOK_STATS_SCOPE = "user.info.stats";
export const TIKTOK_VIDEO_LIST_SCOPE = "video.list";
export const TIKTOK_DEFAULT_SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.upload",
  "video.publish",
  "video.list",
] as const;

export function buildTikTokUserInfoFields(grantedScopesRaw?: string): string[] {
  const scopes = new Set(
    (grantedScopesRaw ?? "")
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const fields = ["open_id", "union_id", "display_name", "avatar_url"];
  if (scopes.has(TIKTOK_PROFILE_SCOPE)) {
    fields.push("username", "bio_description", "profile_deep_link", "is_verified");
  }
  if (scopes.has(TIKTOK_STATS_SCOPE)) {
    fields.push("follower_count", "following_count", "likes_count", "video_count");
  }
  return fields;
}

export function isTikTokOAuthConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.TIKTOK_CLIENT_KEY.trim() && env.TIKTOK_CLIENT_SECRET.trim());
}

export function createTikTokOAuthStatePayload(mode: TikTokOAuthFlowMode = "redirect") {
  // TikTok Desktop PKCE expects hex-encoded SHA-256 digest (not base64url)
  return createSignedOAuthState({
    namespace: "tiktok-oauth",
    mode,
    pkce: { verifierBytes: 48, challengeEncoding: "hex" },
  });
}

export function readTikTokOAuthModeFromCookie(
  cookieValue: string | undefined
): TikTokOAuthFlowMode {
  return readSignedOAuthMode(cookieValue, true);
}

export function verifyTikTokOAuthStateCookie(
  cookieValue: string | undefined,
  returnedState: string | null
) {
  return verifySignedOAuthState({
    namespace: "tiktok-oauth",
    providerLabel: "TikTok",
    cookieValue,
    returnedState,
    hasPkce: true,
  });
}

export function buildTikTokAuthorizeUrl(opts: {
  state: string;
  codeChallenge: string;
  includePublishScope?: boolean;
  includeProfileStatsScopes?: boolean;
  includeVideoListScope?: boolean;
  scopes?: readonly string[];
}): string {
  const env = getEnv();
  let scopes: readonly string[];
  if (opts.scopes?.length) {
    scopes = opts.scopes;
  } else {
    const resolved: string[] = ["user.info.basic"];
    if (opts.includeProfileStatsScopes !== false) {
      resolved.push(TIKTOK_PROFILE_SCOPE, TIKTOK_STATS_SCOPE);
    }
    resolved.push("video.upload");
    if (opts.includePublishScope !== false) {
      resolved.push(TIKTOK_PUBLISH_SCOPE);
    }
    if (opts.includeVideoListScope !== false) {
      resolved.push(TIKTOK_VIDEO_LIST_SCOPE);
    }
    scopes = resolved;
  }
  const params = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    response_type: "code",
    scope: scopes.join(","),
    redirect_uri: env.TIKTOK_REDIRECT_URI,
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${TIKTOK_AUTH_URL}?${params.toString()}`;
}

export type TikTokTokenResponse = {
  open_id?: string;
  scope?: string;
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
  message?: string;
};

export async function exchangeTikTokAuthCode(
  code: string,
  codeVerifier: string
): Promise<TikTokTokenResponse> {
  const env = getEnv();
  const body = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    client_secret: env.TIKTOK_CLIENT_SECRET,
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: env.TIKTOK_REDIRECT_URI,
  });

  const res = await fetchWithTimeout(TIKTOK_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as TikTokTokenResponse;
  if (!res.ok || !data.access_token || !data.open_id) {
    throw new Error(
      data.error_description ||
        data.message ||
        data.error ||
        `TikTok token exchange failed (HTTP ${res.status})`
    );
  }
  return data;
}

export type TikTokUserProfile = {
  openId: string;
  unionId: string | null;
  displayName: string;
  avatarUrl: string | null;
  username: string | null;
  profileDeepLink: string | null;
  bioDescription: string | null;
  isVerified: boolean;
  followerCount: number | null;
  followingCount: number | null;
  likesCount: number | null;
  videoCount: number | null;
};

export async function fetchAuthenticatedTikTokUser(
  accessToken: string,
  fallbackOpenId: string,
  grantedScopesRaw?: string
): Promise<TikTokUserProfile> {
  const fields = buildTikTokUserInfoFields(grantedScopesRaw);
  const url = `${TIKTOK_USER_INFO_BASE_URL}?fields=${encodeURIComponent(fields.join(","))}`;
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = (await res.json().catch(() => ({}))) as {
    data?: {
      user?: {
        open_id?: string;
        union_id?: string;
        display_name?: string;
        avatar_url?: string;
        username?: string;
        profile_deep_link?: string;
        bio_description?: string;
        is_verified?: boolean;
        follower_count?: number;
        following_count?: number;
        likes_count?: number;
        video_count?: number;
      };
    };
    error?: { code?: string; message?: string };
  };

  if (!res.ok || (payload.error?.code && payload.error.code !== "ok")) {
    throw new Error(
      payload.error?.message || `Failed to read TikTok user profile (HTTP ${res.status})`
    );
  }

  const user = payload.data?.user;
  const openId = user?.open_id || fallbackOpenId;
  return {
    openId,
    unionId: user?.union_id ?? null,
    displayName: user?.display_name?.trim() || `TikTok (${openId.slice(0, 8)})`,
    avatarUrl: user?.avatar_url ?? null,
    username: user?.username?.trim() || null,
    profileDeepLink: user?.profile_deep_link ?? null,
    bioDescription: user?.bio_description ?? null,
    isVerified: Boolean(user?.is_verified),
    followerCount: typeof user?.follower_count === "number" ? user.follower_count : null,
    followingCount: typeof user?.following_count === "number" ? user.following_count : null,
    likesCount: typeof user?.likes_count === "number" ? user.likes_count : null,
    videoCount: typeof user?.video_count === "number" ? user.video_count : null,
  };
}

export async function upsertTikTokConnectedAccount(
  tokens: TikTokTokenResponse,
  profile: TikTokUserProfile
) {
  if (!tokens.access_token) {
    throw new Error("Missing access_token in TikTok token response.");
  }

  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000)
    : null;
  const encryptedAccess = encryptSecret(tokens.access_token);
  const encryptedRefresh = tokens.refresh_token
    ? encryptSecret(tokens.refresh_token)
    : undefined;
  const normalizedScopes = tokens.scope
    ? tokens.scope.replace(/,/g, " ").trim()
    : TIKTOK_BASE_SCOPES.join(" ");
  const capabilitiesJson = JSON.stringify({
    unionId: profile.unionId,
    avatarUrl: profile.avatarUrl,
    username: profile.username,
    profileDeepLink: profile.profileDeepLink,
    isVerified: profile.isVerified,
    followerCount: profile.followerCount,
    followingCount: profile.followingCount,
    likesCount: profile.likesCount,
    videoCount: profile.videoCount,
    canUploadInboxDraft: normalizedScopes.includes("video.upload"),
    canDirectPublish: normalizedScopes.includes(TIKTOK_PUBLISH_SCOPE),
    canListVideos: normalizedScopes.includes(TIKTOK_VIDEO_LIST_SCOPE),
  });

  const existing = await prisma.connectedAccount.findUnique({
    where: {
      platform_platformAccountId: {
        platform: "TIKTOK",
        platformAccountId: profile.openId,
      },
    },
  });

  if (existing) {
    return prisma.connectedAccount.update({
      where: { id: existing.id },
      data: {
        displayName: profile.displayName,
        tokenCiphertext: encryptedAccess,
        ...(encryptedRefresh ? { refreshTokenCiphertext: encryptedRefresh } : {}),
        expiresAt,
        scopes: normalizedScopes || existing.scopes,
        capabilitiesJson,
        status: "CONNECTED",
      },
    });
  }

  return prisma.connectedAccount.create({
    data: {
      platform: "TIKTOK",
      platformAccountId: profile.openId,
      displayName: profile.displayName,
      tokenCiphertext: encryptedAccess,
      refreshTokenCiphertext: encryptedRefresh ?? null,
      expiresAt,
      scopes: normalizedScopes,
      capabilitiesJson,
      status: "CONNECTED",
    },
  });
}

export async function getValidTikTokAccessToken(accountId: string): Promise<{
  accessToken: string;
  scopes: string[];
}> {
  const account = await prisma.connectedAccount.findUnique({
    where: { id: accountId },
  });
  if (!account || account.platform !== "TIKTOK") {
    throw new Error("Connected TikTok account not found.");
  }
  if (account.status === "DISCONNECTED") {
    throw new Error("TikTok account is disconnected. Reconnect it in Accounts.");
  }

  const scopes = account.scopes.split(/[\s,]+/).filter(Boolean);
  const nowPlusBuffer = Date.now() + 2 * 60 * 1000;
  if (account.expiresAt && account.expiresAt.getTime() > nowPlusBuffer) {
    return {
      accessToken: decryptSecret(account.tokenCiphertext),
      scopes,
    };
  }

  if (!account.refreshTokenCiphertext) {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "REAUTH_REQUIRED" },
    });
    throw new Error(
      "TikTok access token expired and no refresh token is stored. Reconnect your account in Accounts."
    );
  }

  const env = getEnv();
  const refreshToken = decryptSecret(account.refreshTokenCiphertext);
  const body = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    client_secret: env.TIKTOK_CLIENT_SECRET,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const res = await fetchWithTimeout(TIKTOK_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as TikTokTokenResponse;

  if (!res.ok || !data.access_token) {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "REAUTH_REQUIRED" },
    });
    throw new Error(
      data.error_description ||
        data.message ||
        data.error ||
        `TikTok token refresh failed (HTTP ${res.status}). Reconnect in Accounts.`
    );
  }

  const nextExpiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000)
    : null;
  const nextScopes = data.scope ? data.scope.replace(/,/g, " ").trim() : account.scopes;

  await prisma.connectedAccount.update({
    where: { id: account.id },
    data: {
      tokenCiphertext: encryptSecret(data.access_token),
      ...(data.refresh_token
        ? { refreshTokenCiphertext: encryptSecret(data.refresh_token) }
        : {}),
      expiresAt: nextExpiresAt,
      scopes: nextScopes,
      status: "CONNECTED",
    },
  });

  return {
    accessToken: data.access_token,
    scopes: nextScopes.split(/[\s,]+/).filter(Boolean),
  };
}

export async function revokeTikTokTokenBestEffort(tokenCiphertext: string | null) {
  if (!tokenCiphertext || !isTikTokOAuthConfigured()) return;
  try {
    const env = getEnv();
    const token = decryptSecret(tokenCiphertext);
    const body = new URLSearchParams({
      client_key: env.TIKTOK_CLIENT_KEY,
      client_secret: env.TIKTOK_CLIENT_SECRET,
      token,
    });
    await fetchWithTimeout(TIKTOK_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch {
    // Best-effort revocation; local disconnect always proceeds.
  }
}
