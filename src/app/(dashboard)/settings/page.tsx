import { getHubzProjectsRoot, getMediaRoot } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { SettingsClient } from "@/features/settings/settings-client";

export const dynamic = "force-dynamic";

const SETTINGS_KEYS = [
  "defaultYoutubeCategoryId",
  "enableInstagramTunnel",
  "enableAutoImportWatcher",
  "publicMediaBaseUrl",
  "worker.tunnelStatus",
  "worker.activeTunnelUrl",
  "worker.autoImportLastScanAt",
  "worker.autoImportLastImportedSlugs",
];

function isHeartbeatFresh(value: string | undefined): boolean {
  if (!value) return false;
  return Date.now() - new Date(value).getTime() < 35_000;
}

export default async function SettingsPage() {
  const [rows, heartbeat] = await Promise.all([
    prisma.appSetting.findMany({
      where: { key: { in: SETTINGS_KEYS } },
    }),
    prisma.appSetting.findUnique({ where: { key: "worker.heartbeat" } }),
  ]);
  const map: Record<string, string> = {
    defaultYoutubeCategoryId: "27",
    enableInstagramTunnel: "false",
    enableAutoImportWatcher: "false",
    publicMediaBaseUrl: "",
  };
  for (const r of rows) map[r.key] = r.value;

  const workerOnline = isHeartbeatFresh(heartbeat?.value);

  return (
    <SettingsClient
      initialSettings={map}
      initialWorkerOnline={workerOnline}
      hubzProjectsRoot={getHubzProjectsRoot()}
      mediaRoot={getMediaRoot()}
    />
  );
}
