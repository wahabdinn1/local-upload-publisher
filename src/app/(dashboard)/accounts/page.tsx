import {
  AccountsClient,
  type AccountSummary,
  type ProviderSpec,
} from "@/features/accounts/accounts-client";
import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; channel?: string; error?: string }>;
}) {
  const [accounts, params] = await Promise.all([
    prisma.connectedAccount.findMany({
      orderBy: [{ platform: "asc" }, { createdAt: "desc" }],
    }),
    searchParams,
  ]);
  const env = getEnv();

  const initialAccounts: AccountSummary[] = accounts.map((a) => {
    let customUrl: string | null = null;
    let canSetCustomThumbnails = false;
    let canCreateContent = false;
    let linkedPageName: string | null = null;
    if (a.capabilitiesJson) {
      try {
        const parsed = JSON.parse(a.capabilitiesJson) as {
          customUrl?: string | null;
          canSetCustomThumbnails?: boolean;
          canCreateContent?: boolean;
          linkedPageName?: string | null;
          username?: string | null;
        };
        customUrl = parsed.customUrl ?? (parsed.username ? `@${parsed.username}` : null);
        canSetCustomThumbnails = Boolean(parsed.canSetCustomThumbnails);
        canCreateContent = Boolean(parsed.canCreateContent);
        linkedPageName = parsed.linkedPageName ?? null;
      } catch {
        // ignore malformed capabilities JSON
      }
    }
    return {
      id: a.id,
      platform: a.platform,
      platformAccountId: a.platformAccountId,
      displayName: a.displayName,
      status: a.status,
      scopes: a.scopes,
      expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
      customUrl,
      canSetCustomThumbnails,
      canCreateContent,
      linkedPageName,
    };
  });

  const providers: ProviderSpec[] = [
    {
      id: "youtube",
      platforms: ["YOUTUBE"],
      phase: "Phase 1 (Live)",
      configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      redirectUri: env.GOOGLE_REDIRECT_URI,
      envHint: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      requirements: [
        "Google Cloud Console: enable YouTube Data API v3 (default 100 uploads/day upload bucket).",
        "Set OAuth Consent Screen to In Production so refresh tokens do not expire every 7 days.",
        "Phone-verified channel unlocks custom thumbnails; optional youtube.force-ssl scope enables .srt caption uploads.",
      ],
    },
    {
      id: "meta",
      platforms: ["FACEBOOK", "INSTAGRAM"],
      phase: "Phase 2 & 3 (Live)",
      configured: Boolean(env.META_APP_ID && env.META_APP_SECRET),
      redirectUri: env.META_REDIRECT_URI,
      envHint: ["META_APP_ID", "META_APP_SECRET"],
      requirements: [
        "Facebook requires a Page (not a personal profile) with CREATE_CONTENT task assigned.",
        "Facebook Reels (video_reels) enforces 3 to 90s (30 Reels/24h, 10m to 29d schedule); videos over 90s fall back to Page Video.",
        "Instagram requires a Professional account (Creator or Business) linked to a Facebook Page.",
        "Instagram Reels uploads stream directly to rupload.facebook.com (3s to 15m, 100 posts/24h, no public tunnel needed).",
      ],
    },
    {
      id: "tiktok",
      platforms: ["TIKTOK"],
      phase: "Phase 4 (Assisted)",
      configured: true,
      redirectUri: env.TIKTOK_REDIRECT_URI,
      envHint: [],
      requirements: [
        "Default workflow: Assisted Mode (Action Required) with 1-click copy caption and pinned comment for TikTok Web Scheduler.",
        "Unaudited Direct Post API clients are locked to SELF_ONLY and personal utility uploaders are ineligible for audit.",
        "Optional upgrade: Inbox Draft Upload (video.upload) if scope is approved in TikTok Developer Portal.",
      ],
    },
  ];

  return (
    <AccountsClient
      initialAccounts={initialAccounts}
      providers={providers}
      callbackStatus={{
        connected: params.connected,
        channel: params.channel,
        error: params.error,
      }}
    />
  );
}
