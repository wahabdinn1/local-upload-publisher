import { getHubzProjectsRoot, getMediaRoot } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { SettingsClient } from "@/features/settings/settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const rows = await prisma.appSetting.findMany();
  const map: Record<string, string> = {
    defaultTimezone: "Asia/Jakarta",
    defaultYoutubeCategoryId: "27",
    defaultYoutubeLanguage: "id",
    facebookOver90sDefaultBehavior: "FALLBACK_PAGE_VIDEO",
    enableInstagramTunnel: "false",
    enableAutoImportWatcher: "false",
    publicMediaBaseUrl: "",
  };
  for (const r of rows) map[r.key] = r.value;

  return (
    <SettingsClient
      initialSettings={map}
      hubzProjectsRoot={getHubzProjectsRoot()}
      mediaRoot={getMediaRoot()}
    />
  );
}
