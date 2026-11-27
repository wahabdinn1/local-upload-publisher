import crypto from "node:crypto";
import { createHmacSignature, decryptSecret, encryptSecret, verifyHmacSignature } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import type { OAuthFlowMode } from "@/lib/oauth/google";
import { prisma } from "@/lib/prisma";

export const META_OAUTH_STATE_COOKIE = "hubz_meta_oauth_state";

export const META_CORE_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
] as const;

export const META_BUSINESS_SCOPE = "business_management";

export const META_INSIGHTS_SCOPES = ["instagram_manage_insights"] as const;

export const META_COMMENT_SCOPES = [
  "pages_manage_engagement",
  "instagram_manage_comments",
] as const;

export function isMetaOAuthConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.META_APP_ID.trim() && env.META_APP_SECRET.trim());
}

export function createMetaOAuthStatePayload(mode: OAuthFlowMode = "redirect"): {
  state: string;
  cookieValue: string;
} {
  const state = crypto.randomBytes(24).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1000);
  const raw = `${state}.${issuedAt}.${mode}`;
  const sig = createHmacSignature(`meta-oauth:${raw}`);
  return {
    state,
    cookieValue: `${raw}.${sig}`,
  };
}

export function readMetaOAuthModeFromCookie(cookieValue: string | undefined): OAuthFlowMode {
  if (!cookieValue) return "redirect";
  const parts = cookieValue.split(".");
  return parts.length === 4 && parts[2] === "popup" ? "popup" : "redirect";
}

export function verifyMetaOAuthStateCookie(
  cookieValue: string | undefined,
  returnedState: string | null
): { ok: true; mode: OAuthFlowMode } | { ok: false; reason: string } {
  if (!cookieValue || !returnedState) {
    return { ok: false, reason: "Missing Meta OAuth state parameter or session cookie." };
  }
  const parts = cookieValue.split(".");
  if (parts.length !== 4) {
    return { ok: false, reason: "Malformed Meta OAuth state cookie." };
  }
  const [expectedState, issuedAtRaw, modeRaw, sig] = parts;
  const mode: OAuthFlowMode = modeRaw === "popup" ? "popup" : "redirect";
  const raw = `${expectedState}.${issuedAtRaw}.${modeRaw}`;
  if (!verifyHmacSignature(`meta-oauth:${raw}`, sig)) {
    return { ok: false, reason: "Invalid Meta OAuth state signature." };
  }
  const issuedAt = Number(issuedAtRaw);
  const ageSec = Math.floor(Date.now() / 1000) - issuedAt;
  if (!Number.isFinite(issuedAt) || ageSec < 0 || ageSec > 600) {
    return { ok: false, reason: "Meta OAuth state expired (10 minute limit). Please try again." };
  }
  const a = Buffer.from(expectedState);
  const b = Buffer.from(returnedState);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "Meta OAuth state mismatch (possible CSRF)." };
  }
  return { ok: true, mode };
}

export function buildMetaAuthorizeUrl(opts: {
  state: string;
  includeBusinessScope: boolean;
  includeInsightsScope?: boolean;
  includeCommentsScope?: boolean;
  appId?: string;
  redirectUri?: string;
  graphVersion?: string;
}): string {
  const env = opts.appId ? null : getEnv();
  const appId = opts.appId ?? env!.META_APP_ID;
  const redirectUri = opts.redirectUri ?? env!.META_REDIRECT_URI;
  const graphVersion = opts.graphVersion ?? env!.META_GRAPH_API_VERSION;

  const scopes: string[] = [...META_CORE_SCOPES];
  if (opts.includeBusinessScope) {
    scopes.push(META_BUSINESS_SCOPE);
  }
  if (opts.includeInsightsScope) {
    scopes.push(...META_INSIGHTS_SCOPES);
  }
  if (opts.includeCommentsScope) {
    scopes.push(...META_COMMENT_SCOPES);
  }

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(","),
    state: opts.state,
  });
  if (opts.includeInsightsScope || opts.includeCommentsScope) {
    params.set("auth_type", "rerequest");
  }

  return `https://www.facebook.com/${graphVersion}/dialog/oauth?${params.toString()}`;
}

type MetaTokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: { message?: string; code?: number };
};

export async function exchangeMetaAuthCodeForLongLivedUserToken(
  code: string
): Promise<{ userAccessToken: string; expiresInSec: number | null }> {
  const env = getEnv();
  const base = `https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/oauth/access_token`;

  // 1. Exchange authorization code for short-lived user token
  const shortParams = new URLSearchParams({
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    redirect_uri: env.META_REDIRECT_URI,
    code,
  });
  const shortRes = await fetch(`${base}?${shortParams.toString()}`);
  const shortData = (await shortRes.json().catch(() => ({}))) as MetaTokenResponse;
  if (!shortRes.ok || !shortData.access_token) {
    throw new Error(
      shortData.error?.message || `Meta code exchange failed (HTTP ${shortRes.status}).`
    );
  }

  // 2. Exchange short-lived user token for 60-day long-lived user token
  const longParams = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    fb_exchange_token: shortData.access_token,
  });
  const longRes = await fetch(`${base}?${longParams.toString()}`);
  const longData = (await longRes.json().catch(() => ({}))) as MetaTokenResponse;
  if (!longRes.ok || !longData.access_token) {
    // Fall back to short-lived token if Meta already returned a long-lived token
    return {
      userAccessToken: shortData.access_token,
      expiresInSec: shortData.expires_in ?? null,
    };
  }

  return {
    userAccessToken: longData.access_token,
    expiresInSec: longData.expires_in ?? null,
  };
}

export type DiscoveredMetaPage = {
  pageId: string;
  name: string;
  pageAccessToken: string;
  tasks: string[];
  canCreateContent: boolean;
  instagram: {
    id: string;
    username: string | null;
    name: string | null;
  } | null;
};

type RawMetaPagesPayload = {
  data?: Array<{
    id?: string;
    name?: string;
    access_token?: string;
    tasks?: string[];
    instagram_business_account?: {
      id?: string;
      username?: string;
      name?: string;
    };
  }>;
  error?: { message?: string; code?: number };
};

export function parseMetaPagesResponse(payload: RawMetaPagesPayload): {
  pages: DiscoveredMetaPage[];
} {
  const pages: DiscoveredMetaPage[] = [];
  for (const row of payload.data ?? []) {
    if (!row.id || !row.access_token) continue;
    const tasks = Array.isArray(row.tasks) ? row.tasks : [];
    const ig = row.instagram_business_account?.id
      ? {
          id: row.instagram_business_account.id,
          username: row.instagram_business_account.username ?? null,
          name: row.instagram_business_account.name ?? null,
        }
      : null;

    pages.push({
      pageId: row.id,
      name: row.name || `Facebook Page ${row.id}`,
      pageAccessToken: row.access_token,
      tasks,
      canCreateContent:
        tasks.length === 0 || tasks.includes("CREATE_CONTENT") || tasks.includes("MANAGE"),
      instagram: ig,
    });
  }
  return { pages };
}

export async function fetchMetaGrantedScopes(
  longLivedUserToken: string
): Promise<string[]> {
  const env = getEnv();
  const url = new URL(`https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/me/permissions`);
  url.searchParams.set("access_token", longLivedUserToken);
  const res = await fetch(url.toString()).catch(() => null);
  if (!res?.ok) return [...META_CORE_SCOPES];
  const data = (await res.json().catch(() => ({}))) as {
    data?: Array<{ permission?: string; status?: string }>;
  };
  const granted = (data.data ?? [])
    .filter((row) => row.status === "granted" && typeof row.permission === "string")
    .map((row) => row.permission!);
  return granted.length > 0 ? granted : [...META_CORE_SCOPES];
}

export async function fetchMetaPagesAndInstagram(
  longLivedUserToken: string
): Promise<DiscoveredMetaPage[]> {
  const env = getEnv();
  const fields = "id,name,access_token,tasks,instagram_business_account{id,username,name}";
  const url = new URL(`https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/me/accounts`);
  url.searchParams.set("fields", fields);
  url.searchParams.set("limit", "50");
  url.searchParams.set("access_token", longLivedUserToken);

  const res = await fetch(url.toString());
  const data = (await res.json().catch(() => ({}))) as RawMetaPagesPayload;
  if (!res.ok) {
    throw new Error(
      data.error?.message || `Failed to list Facebook Pages from Meta (HTTP ${res.status}).`
    );
  }

  const { pages } = parseMetaPagesResponse(data);
  if (pages.length === 0) {
    throw new Error(
      "No Facebook Pages found on this Meta account. Ensure you manage a Facebook Page and granted pages_show_list."
    );
  }
  return pages;
}

export async function upsertMetaConnectedAccounts(opts: {
  pages: DiscoveredMetaPage[];
  longLivedUserToken: string;
  scopes: string[];
}): Promise<{ facebookCount: number; instagramCount: number; summaryLabel: string }> {
  const encryptedUserToken = encryptSecret(opts.longLivedUserToken);
  const scopeStr = opts.scopes.join(" ");
  let facebookCount = 0;
  let instagramCount = 0;
  const connectedNames: string[] = [];

  for (const page of opts.pages) {
    const encryptedPageToken = encryptSecret(page.pageAccessToken);
    const pageCaps = JSON.stringify({
      tasks: page.tasks,
      canCreateContent: page.canCreateContent,
      linkedInstagramId: page.instagram?.id ?? null,
      linkedInstagramUsername: page.instagram?.username ?? null,
    });

    await prisma.connectedAccount.upsert({
      where: {
        platform_platformAccountId: {
          platform: "FACEBOOK",
          platformAccountId: page.pageId,
        },
      },
      create: {
        platform: "FACEBOOK",
        platformAccountId: page.pageId,
        linkedPageId: page.pageId,
        displayName: page.name,
        tokenCiphertext: encryptedPageToken,
        refreshTokenCiphertext: encryptedUserToken,
        expiresAt: null, // Page tokens minted from a long-lived user token do not expire on a timer
        scopes: scopeStr,
        capabilitiesJson: pageCaps,
        status: "CONNECTED",
      },
      update: {
        displayName: page.name,
        linkedPageId: page.pageId,
        tokenCiphertext: encryptedPageToken,
        refreshTokenCiphertext: encryptedUserToken,
        expiresAt: null,
        scopes: scopeStr,
        capabilitiesJson: pageCaps,
        status: "CONNECTED",
      },
    });
    facebookCount += 1;
    connectedNames.push(page.name);

    if (page.instagram) {
      const igLabel = page.instagram.username
        ? `@${page.instagram.username}`
        : page.instagram.name || `Instagram ${page.instagram.id}`;
      const igCaps = JSON.stringify({
        username: page.instagram.username,
        linkedPageName: page.name,
        canCreateContent: page.canCreateContent,
      });

      await prisma.connectedAccount.upsert({
        where: {
          platform_platformAccountId: {
            platform: "INSTAGRAM",
            platformAccountId: page.instagram.id,
          },
        },
        create: {
          platform: "INSTAGRAM",
          platformAccountId: page.instagram.id,
          linkedPageId: page.pageId,
          displayName: igLabel,
          tokenCiphertext: encryptedPageToken,
          refreshTokenCiphertext: encryptedUserToken,
          expiresAt: null,
          scopes: scopeStr,
          capabilitiesJson: igCaps,
          status: "CONNECTED",
        },
        update: {
          linkedPageId: page.pageId,
          displayName: igLabel,
          tokenCiphertext: encryptedPageToken,
          refreshTokenCiphertext: encryptedUserToken,
          expiresAt: null,
          scopes: scopeStr,
          capabilitiesJson: igCaps,
          status: "CONNECTED",
        },
      });
      instagramCount += 1;
      connectedNames.push(igLabel);
    }
  }

  return {
    facebookCount,
    instagramCount,
    summaryLabel: connectedNames.slice(0, 3).join(", "),
  };
}

export async function getValidMetaAccountToken(
  accountId: string,
  expectedPlatform: "FACEBOOK" | "INSTAGRAM"
): Promise<{
  accessToken: string;
  platformAccountId: string;
  linkedPageId: string | null;
  capabilities: Record<string, unknown>;
}> {
  const account = await prisma.connectedAccount.findUnique({
    where: { id: accountId },
  });
  if (!account || account.platform !== expectedPlatform) {
    throw new Error(`Connected ${expectedPlatform} account not found.`);
  }
  if (account.status === "DISCONNECTED") {
    throw new Error(`${expectedPlatform} account is disconnected. Reconnect it in Accounts.`);
  }
  if (account.status === "REAUTH_REQUIRED") {
    throw new Error(
      `${expectedPlatform} access token requires re-authentication. Reconnect Meta in Accounts.`
    );
  }

  const capabilities = account.capabilitiesJson
    ? (JSON.parse(account.capabilitiesJson) as Record<string, unknown>)
    : {};

  return {
    accessToken: decryptSecret(account.tokenCiphertext),
    platformAccountId: account.platformAccountId,
    linkedPageId: account.linkedPageId,
    capabilities,
  };
}

export async function markMetaAccountReauthRequired(accountId: string) {
  await prisma.connectedAccount
    .update({
      where: { id: accountId },
      data: { status: "REAUTH_REQUIRED" },
    })
    .catch(() => null);
}
