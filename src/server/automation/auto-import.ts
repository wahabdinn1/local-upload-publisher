import {
  importHubzProjects,
  refreshImportedHubzMetadata,
  scanHubzProjects,
} from "@/features/hubz-importer/scanner";
import { prisma } from "@/lib/prisma";

export const AUTO_IMPORT_SETTING_KEY = "enableAutoImportWatcher";
export const AUTO_IMPORT_LAST_SCAN_KEY = "worker.autoImportLastScanAt";
export const AUTO_IMPORT_LAST_COUNT_KEY = "worker.autoImportLastImportedCount";
export const AUTO_IMPORT_LAST_SLUGS_KEY = "worker.autoImportLastImportedSlugs";

// Wait at least 15 seconds after the MP4's last modification time so Remotion/FFmpeg finishes flushing
export const DEFAULT_FILE_STABILITY_MS = 15_000;

export type AutoImportProjectCandidate = {
  slug: string;
  alreadyImported: boolean;
  videoSizeBytes: number;
  videoMtimeMs: number;
};

export function selectStableProjectsToAutoImport(
  projects: AutoImportProjectCandidate[],
  nowMs = Date.now(),
  stabilityWindowMs = DEFAULT_FILE_STABILITY_MS
): string[] {
  return projects
    .filter(
      (project) =>
        !project.alreadyImported &&
        project.videoSizeBytes > 0 &&
        nowMs - project.videoMtimeMs >= stabilityWindowMs
    )
    .map((project) => project.slug);
}

export async function runAutoImportScanIfEnabled(): Promise<{
  enabled: boolean;
  importedSlugs: string[];
  refreshedSlugs: string[];
  skippedCount: number;
}> {
  const setting = await prisma.appSetting
    .findUnique({ where: { key: AUTO_IMPORT_SETTING_KEY } })
    .catch(() => null);
  if (setting?.value !== "true") {
    return { enabled: false, importedSlugs: [], refreshedSlugs: [], skippedCount: 0 };
  }

  const now = new Date();
  const scan = await scanHubzProjects();
  const slugs = selectStableProjectsToAutoImport(scan.projects, now.getTime());

  let importedSlugs: string[] = [];
  if (slugs.length > 0) {
    const results = await importHubzProjects(slugs);
    importedSlugs = results
      .filter((r) => r.status === "imported")
      .map((r) => r.slug);
    if (importedSlugs.length > 0) {
      console.log(
        `[worker] Auto-imported ${importedSlugs.length} new project(s): ${importedSlugs.join(", ")}`
      );
    }
  }

  const refreshed = await refreshImportedHubzMetadata(undefined, {
    minStabilityMs: DEFAULT_FILE_STABILITY_MS,
    skipUnchangedMtime: true,
    nowMs: now.getTime(),
  }).catch(() => null);
  const refreshedSlugs =
    refreshed?.results.filter((r) => r.status === "updated").map((r) => r.slug) ?? [];
  if (refreshedSlugs.length > 0) {
    console.log(
      `[worker] Auto-synced metadata/assets for ${refreshedSlugs.length} project(s): ${refreshedSlugs.join(", ")}`
    );
  }

  const updates: Array<[string, string]> = [
    [AUTO_IMPORT_LAST_SCAN_KEY, now.toISOString()],
    [AUTO_IMPORT_LAST_COUNT_KEY, String(importedSlugs.length)],
  ];
  if (importedSlugs.length > 0) {
    updates.push([AUTO_IMPORT_LAST_SLUGS_KEY, importedSlugs.join(", ")]);
  }

  await Promise.all(
    updates.map(([key, value]) =>
      prisma.appSetting
        .upsert({
          where: { key },
          create: { key, value },
          update: { value },
        })
        .catch(() => null)
    )
  );

  return {
    enabled: true,
    importedSlugs,
    refreshedSlugs,
    skippedCount: scan.projects.length - slugs.length,
  };
}
