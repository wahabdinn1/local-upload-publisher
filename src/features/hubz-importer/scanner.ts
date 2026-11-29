import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getHubzProjectsRoots, getMediaRoot } from "@/lib/env";
import {
  computeFileSha256,
  detectMimeType,
  probeMediaFile,
  resolveSafeMediaPath,
} from "@/lib/media/ffprobe";
import { prisma } from "@/lib/prisma";
import {
  ParsedHubzKit,
  parseHubzKitJson,
  parseHubzMetadataMarkdown,
} from "./parser";

export type ScannedHubzProject = {
  slug: string;
  videoFileName: string;
  videoSizeBytes: number;
  videoMtimeMs: number;
  hasSubtitle: boolean;
  hasThumb9x16: boolean;
  hasThumb16x9: boolean;
  hasMetadata: boolean;
  kit: ParsedHubzKit | null;
  alreadyImported: boolean;
  importedVideoId: string | null;
};

function findPrimaryMp4(outDir: string, slug: string): string | null {
  if (!fs.existsSync(outDir)) return null;
  const preferred = path.join(outDir, `${slug}.mp4`);
  if (fs.existsSync(preferred) && fs.statSync(preferred).isFile()) {
    return preferred;
  }
  const files = fs
    .readdirSync(outDir)
    .filter((f) => f.toLowerCase().endsWith(".mp4"))
    .sort();
  return files.length > 0 ? path.join(outDir, files[0]) : null;
}

function findPrimarySrt(outDir: string, slug: string): string | null {
  if (!fs.existsSync(outDir)) return null;
  const preferred = path.join(outDir, `${slug}.srt`);
  if (fs.existsSync(preferred) && fs.statSync(preferred).isFile()) {
    return preferred;
  }
  const files = fs
    .readdirSync(outDir)
    .filter((f) => f.toLowerCase().endsWith(".srt"))
    .sort();
  return files.length > 0 ? path.join(outDir, files[0]) : null;
}

function readProjectKit(publishingDir: string): ParsedHubzKit | null {
  const kitJsonPath = path.join(publishingDir, "kit.json");
  if (fs.existsSync(kitJsonPath)) {
    try {
      return parseHubzKitJson(fs.readFileSync(kitJsonPath, "utf8"));
    } catch {
      // Fallback to metadata.md
    }
  }
  const metadataPath = path.join(publishingDir, "metadata.md");
  if (fs.existsSync(metadataPath)) {
    return parseHubzMetadataMarkdown(fs.readFileSync(metadataPath, "utf8"));
  }
  return null;
}

export async function scanHubzProjects(): Promise<{
  rootPath: string;
  exists: boolean;
  projects: ScannedHubzProject[];
}> {
  const roots = getHubzProjectsRoots();
  const existingRoots = roots.filter((r) => fs.existsSync(r));
  const rootPath = roots.join(", ");
  if (existingRoots.length === 0) {
    return { rootPath, exists: false, projects: [] };
  }

  const existingVideos = await prisma.video.findMany({
    where: { sourceProjectSlug: { not: null } },
    select: { id: true, sourceProjectSlug: true },
  });
  const importedBySlug = new Map(
    existingVideos
      .filter((v) => v.sourceProjectSlug)
      .map((v) => [v.sourceProjectSlug!, v.id])
  );

  const seenSlugs = new Set<string>();
  const projects: ScannedHubzProject[] = [];

  for (const currentRoot of existingRoots) {
    const entries = fs
      .readdirSync(currentRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const slug = entry.name;
      if (seenSlugs.has(slug)) continue;
      const projectDir = path.join(currentRoot, slug);
      const outDir = path.join(projectDir, "out");
      const publishingDir = path.join(projectDir, "publishing");

      const mp4Path = findPrimaryMp4(outDir, slug);
      if (!mp4Path) continue;

      seenSlugs.add(slug);
      const srtPath = findPrimarySrt(outDir, slug);
      const thumb9x16 = path.join(publishingDir, "thumbnail-9x16.png");
      const thumb16x9 = path.join(publishingDir, "thumbnail-16x9.png");
      const kit = readProjectKit(publishingDir);
      const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Path);

      projects.push({
        slug,
        videoFileName: path.basename(mp4Path),
        videoSizeBytes: stat.size,
        videoMtimeMs: stat.mtimeMs,
        hasSubtitle: Boolean(srtPath),
        hasThumb9x16: fs.existsSync(thumb9x16),
        hasThumb16x9: fs.existsSync(thumb16x9),
        hasMetadata: Boolean(kit),
        kit,
        alreadyImported: importedBySlug.has(slug),
        importedVideoId: importedBySlug.get(slug) ?? null,
      });
    }
  }

  projects.sort((a, b) => a.slug.localeCompare(b.slug));
  return { rootPath, exists: true, projects };
}

/**
 * Lightweight count of unimported project folders for Overview KPIs.
 * Avoids reading and parsing metadata.md / kit.json / statSync on every page load.
 */
export async function countUnimportedHubzProjects(): Promise<number> {
  const roots = getHubzProjectsRoots().filter((r) => fs.existsSync(r));
  if (roots.length === 0) return 0;

  const existingVideos = await prisma.video.findMany({
    where: { sourceProjectSlug: { not: null } },
    select: { sourceProjectSlug: true },
  });
  const importedSlugs = new Set(
    existingVideos.map((v) => v.sourceProjectSlug).filter((s): s is string => Boolean(s))
  );

  const seen = new Set<string>();
  let unimported = 0;

  for (const currentRoot of roots) {
    const entries = fs.readdirSync(currentRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const slug = entry.name;
      if (seen.has(slug) || importedSlugs.has(slug)) continue;
      const outDir = path.join(currentRoot, slug, "out");
      if (findPrimaryMp4(outDir, slug)) {
        seen.add(slug);
        unimported += 1;
      }
    }
  }

  return unimported;
}

function copyAssetToMedia(sourcePath: string, subdir: string, extOverride?: string): string {
  const mediaRoot = getMediaRoot();
  const destDir = path.join(mediaRoot, subdir);
  fs.mkdirSync(destDir, { recursive: true });
  const ext = extOverride ?? (path.extname(sourcePath).toLowerCase() || ".bin");
  const filename = `${crypto.randomUUID()}${ext}`;
  const destPath = path.join(/*turbopackIgnore: true*/ destDir, filename);
  fs.copyFileSync(/*turbopackIgnore: true*/ sourcePath, destPath);
  return path.posix.join(subdir, filename);
}

export function isValidProjectSlug(slug: string): boolean {
  return (
    slug.length > 0 &&
    slug !== "." &&
    slug !== ".." &&
    /^[a-zA-Z0-9._-]+$/.test(slug)
  );
}

export async function importHubzProjects(slugs: string[]) {
  const roots = getHubzProjectsRoots();
  const imported: Array<{ slug: string; videoId: string; status: "imported" | "skipped" | "error"; message?: string }> = [];

  for (const slug of slugs) {
    // Reject path traversal in slug (including "." and "..")
    if (!isValidProjectSlug(slug)) {
      imported.push({ slug, videoId: "", status: "error", message: "Invalid project slug" });
      continue;
    }

    const matchedRoot = roots.find((r) => {
      const candidateOut = path.join(r, slug, "out");
      return Boolean(findPrimaryMp4(candidateOut, slug));
    });

    if (!matchedRoot) {
      imported.push({ slug, videoId: "", status: "error", message: "No MP4 found in out/" });
      continue;
    }

    const projectDir = path.join(matchedRoot, slug);
    const outDir = path.join(projectDir, "out");
    const publishingDir = path.join(projectDir, "publishing");
    const mp4Path = findPrimaryMp4(outDir, slug)!;

    const checksumSha256 = await computeFileSha256(mp4Path);
    const existing = await prisma.video.findFirst({
      where: {
        OR: [{ sourceProjectSlug: slug }, { checksumSha256 }],
      },
    });

    if (existing) {
      imported.push({
        slug,
        videoId: existing.id,
        status: "skipped",
        message: "Already imported (matched slug or SHA-256)",
      });
      continue;
    }

    const probe = await probeMediaFile(mp4Path);
    const copiedRelPaths: string[] = [];
    const copyTracked = (src: string, subdir: string, extOverride?: string) => {
      const rel = copyAssetToMedia(src, subdir, extOverride);
      copiedRelPaths.push(rel);
      return rel;
    };
    const cleanupCopied = () => {
      for (const rel of copiedRelPaths) {
        try {
          fs.rmSync(/*turbopackIgnore: true*/ resolveSafeMediaPath(rel), { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    };

    try {
      const storagePath = copyTracked(mp4Path, "videos", ".mp4");
      const srtPath = findPrimarySrt(outDir, slug);
      const thumb9x16Src = path.join(publishingDir, "thumbnail-9x16.png");
      const thumb16x9Src = path.join(publishingDir, "thumbnail-16x9.png");

      const subtitlePath = srtPath ? copyTracked(srtPath, "subtitles", ".srt") : null;
      const thumbnail9x16Path = fs.existsSync(thumb9x16Src)
        ? copyTracked(thumb9x16Src, "thumbnails", ".png")
        : null;
      const thumbnail16x9Path = fs.existsSync(thumb16x9Src)
        ? copyTracked(thumb16x9Src, "thumbnails", ".png")
        : null;

      const kit = readProjectKit(publishingDir);
      const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Path);

      const video = await prisma.video.create({
        data: {
          sourceProjectSlug: slug,
          originalName: path.basename(mp4Path),
          storedName: path.basename(storagePath),
          storagePath,
          thumbnail9x16Path,
          thumbnail16x9Path,
          subtitlePath,
          mimeType: detectMimeType(mp4Path),
          sizeBytes: stat.size,
          durationMs: probe.durationMs,
          width: probe.width,
          height: probe.height,
          fps: probe.fps,
          videoCodec: probe.videoCodec,
          audioCodec: probe.audioCodec,
          checksumSha256,
          importedKitJson: kit ? JSON.stringify(kit) : null,
        },
      });

      imported.push({ slug, videoId: video.id, status: "imported" });
    } catch (err) {
      cleanupCopied();
      imported.push({
        slug,
        videoId: "",
        status: "error",
        message: err instanceof Error ? err.message : "Failed to import project",
      });
    }
  }

  return imported;
}

export function hasHubzKitChanged(
  existingKitJson: string | null,
  nextKit: ParsedHubzKit | null
): boolean {
  const nextNormalized = nextKit ? JSON.stringify(nextKit) : null;
  if (!existingKitJson && !nextNormalized) return false;
  if (!existingKitJson || !nextNormalized) return true;
  try {
    return JSON.stringify(JSON.parse(existingKitJson)) !== nextNormalized;
  } catch {
    return existingKitJson !== nextNormalized;
  }
}

export function hasHubzVideoChanged(
  existingChecksumSha256: string | null,
  nextChecksumSha256: string | null,
  existingFileExists: boolean
): boolean {
  if (!nextChecksumSha256) return false;
  if (!existingFileExists) return true;
  return existingChecksumSha256 !== nextChecksumSha256;
}

async function prepareReplacedAssetIfChanged(
  sourcePath: string,
  existingRelPath: string | null,
  subdir: string,
  extOverride?: string,
  opts?: { skipUnchangedMtime?: boolean; referenceUpdatedAtMs?: number }
): Promise<{
  changed: boolean;
  nextRelPath: string | null;
  newFullPath: string | null;
  oldFullPathToRemove: string | null;
}> {
  if (!fs.existsSync(/*turbopackIgnore: true*/ sourcePath)) {
    return {
      changed: false,
      nextRelPath: existingRelPath,
      newFullPath: null,
      oldFullPathToRemove: null,
    };
  }
  if (existingRelPath) {
    try {
      const existingFullPath = resolveSafeMediaPath(existingRelPath);
      if (fs.existsSync(/*turbopackIgnore: true*/ existingFullPath)) {
        if (opts?.skipUnchangedMtime && opts.referenceUpdatedAtMs) {
          const srcStat = fs.statSync(/*turbopackIgnore: true*/ sourcePath);
          const dstStat = fs.statSync(/*turbopackIgnore: true*/ existingFullPath);
          if (
            srcStat.size === dstStat.size &&
            srcStat.mtimeMs <= opts.referenceUpdatedAtMs
          ) {
            return {
              changed: false,
              nextRelPath: existingRelPath,
              newFullPath: null,
              oldFullPathToRemove: null,
            };
          }
        }
        const [srcHash, dstHash] = await Promise.all([
          computeFileSha256(sourcePath),
          computeFileSha256(existingFullPath),
        ]);
        if (srcHash === dstHash) {
          return {
            changed: false,
            nextRelPath: existingRelPath,
            newFullPath: null,
            oldFullPathToRemove: null,
          };
        }
        const nextRelPath = copyAssetToMedia(sourcePath, subdir, extOverride);
        return {
          changed: true,
          nextRelPath,
          newFullPath: resolveSafeMediaPath(nextRelPath),
          oldFullPathToRemove: existingFullPath,
        };
      }
    } catch {
      // Fall through to fresh copy if existing stored asset is unreadable
    }
  }
  const nextRelPath = copyAssetToMedia(sourcePath, subdir, extOverride);
  return {
    changed: true,
    nextRelPath,
    newFullPath: resolveSafeMediaPath(nextRelPath),
    oldFullPathToRemove: null,
  };
}

export type RefreshMetadataItemResult = {
  slug: string;
  videoId: string;
  status: "updated" | "unchanged" | "missing" | "skipped";
  changedFields: string[];
};

export async function refreshImportedHubzMetadata(
  slugs?: string[],
  opts?: {
    minStabilityMs?: number;
    skipUnchangedMtime?: boolean;
    nowMs?: number;
  }
): Promise<{
  checked: number;
  updated: number;
  unchanged: number;
  missing: number;
  results: RefreshMetadataItemResult[];
}> {
  const roots = getHubzProjectsRoots();
  const safeSlugs = slugs?.filter((s) => isValidProjectSlug(s));
  const minStabilityMs = opts?.minStabilityMs ?? 0;
  const skipUnchangedMtime = Boolean(opts?.skipUnchangedMtime);
  const nowMs = opts?.nowMs ?? Date.now();

  const videos = await prisma.video.findMany({
    where: {
      sourceProjectSlug: safeSlugs && safeSlugs.length > 0 ? { in: safeSlugs } : { not: null },
    },
    select: {
      id: true,
      sourceProjectSlug: true,
      storagePath: true,
      sizeBytes: true,
      updatedAt: true,
      checksumSha256: true,
      importedKitJson: true,
      thumbnail9x16Path: true,
      thumbnail16x9Path: true,
      subtitlePath: true,
      jobs: {
        where: { status: "PROCESSING" },
        select: { id: true },
        take: 1,
      },
    },
  });

  const results: RefreshMetadataItemResult[] = [];
  let updated = 0;
  let unchanged = 0;
  let missing = 0;

  for (const video of videos) {
    const slug = video.sourceProjectSlug;
    if (!slug || !isValidProjectSlug(slug)) continue;

    const matchedRoot = roots.find((r) =>
      fs.existsSync(/*turbopackIgnore: true*/ path.join(r, slug))
    );
    if (!matchedRoot) {
      missing += 1;
      results.push({ slug, videoId: video.id, status: "missing", changedFields: [] });
      continue;
    }

    const projectDir = path.join(matchedRoot, slug);
    const outDir = path.join(projectDir, "out");
    const publishingDir = path.join(projectDir, "publishing");

    const nextKit = readProjectKit(publishingDir);
    const kitChanged = hasHubzKitChanged(video.importedKitJson, nextKit);

    const mp4Src = findPrimaryMp4(outDir, slug);
    const hasProcessingJob = video.jobs.length > 0;
    let videoUpdateData: Record<string, unknown> | null = null;
    const newlyCopiedFullPaths: string[] = [];
    const oldFullPathsToRemove: string[] = [];

    if (mp4Src && !hasProcessingJob) {
      try {
        const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Src);
        const isStable = minStabilityMs <= 0 || nowMs - stat.mtimeMs >= minStabilityMs;
        if (stat.size > 0 && isStable) {
          let existingFullPath: string | null = null;
          let existingFileExists = false;
          try {
            existingFullPath = resolveSafeMediaPath(video.storagePath);
            existingFileExists = fs.existsSync(/*turbopackIgnore: true*/ existingFullPath);
          } catch {
            existingFileExists = false;
          }

          const unchangedByStat =
            skipUnchangedMtime &&
            existingFileExists &&
            stat.size === video.sizeBytes &&
            stat.mtimeMs <= video.updatedAt.getTime();

          if (!unchangedByStat) {
            const nextChecksumSha256 = await computeFileSha256(mp4Src);
            if (hasHubzVideoChanged(video.checksumSha256, nextChecksumSha256, existingFileExists)) {
              const duplicateOwner = await prisma.video.findFirst({
                where: { checksumSha256: nextChecksumSha256, id: { not: video.id } },
                select: { id: true, sourceProjectSlug: true },
              });
              if (duplicateOwner) {
                console.warn(
                  `[importer] Skipping video replacement for "${slug}": SHA-256 already belongs to "${duplicateOwner.sourceProjectSlug ?? duplicateOwner.id}".`
                );
              } else {
                const probe = await probeMediaFile(mp4Src);
                const nextStoragePath = copyAssetToMedia(mp4Src, "videos", ".mp4");
                newlyCopiedFullPaths.push(resolveSafeMediaPath(nextStoragePath));
                videoUpdateData = {
                  originalName: path.basename(mp4Src),
                  storedName: path.basename(nextStoragePath),
                  storagePath: nextStoragePath,
                  mimeType: detectMimeType(mp4Src),
                  sizeBytes: stat.size,
                  durationMs: probe.durationMs,
                  width: probe.width,
                  height: probe.height,
                  fps: probe.fps,
                  videoCodec: probe.videoCodec,
                  audioCodec: probe.audioCodec,
                  checksumSha256: nextChecksumSha256,
                };
                if (existingFullPath && existingFileExists) {
                  oldFullPathsToRemove.push(existingFullPath);
                }
              }
            }
          }
        }
      } catch {
        // Keep existing stored MP4 intact if source file is temporarily unreadable or half-written
      }
    }

    const sidecarOpts = {
      skipUnchangedMtime,
      referenceUpdatedAtMs: video.updatedAt.getTime(),
    };
    const srtSrc = findPrimarySrt(outDir, slug);
    const thumb9x16Src = path.join(publishingDir, "thumbnail-9x16.png");
    const thumb16x9Src = path.join(publishingDir, "thumbnail-16x9.png");

    const unchangedSidecar = (rel: string | null) => ({
      changed: false,
      nextRelPath: rel,
      newFullPath: null,
      oldFullPathToRemove: null,
    });

    const [srtRes, thumb9x16Res, thumb16x9Res] = hasProcessingJob
      ? [
          unchangedSidecar(video.subtitlePath),
          unchangedSidecar(video.thumbnail9x16Path),
          unchangedSidecar(video.thumbnail16x9Path),
        ]
      : await Promise.all([
          srtSrc
            ? prepareReplacedAssetIfChanged(
                srtSrc,
                video.subtitlePath,
                "subtitles",
                ".srt",
                sidecarOpts
              )
            : Promise.resolve(unchangedSidecar(video.subtitlePath)),
          prepareReplacedAssetIfChanged(
            thumb9x16Src,
            video.thumbnail9x16Path,
            "thumbnails",
            ".png",
            sidecarOpts
          ),
          prepareReplacedAssetIfChanged(
            thumb16x9Src,
            video.thumbnail16x9Path,
            "thumbnails",
            ".png",
            sidecarOpts
          ),
        ]);

    for (const sidecar of [srtRes, thumb9x16Res, thumb16x9Res]) {
      if (sidecar.newFullPath) newlyCopiedFullPaths.push(sidecar.newFullPath);
      if (sidecar.oldFullPathToRemove) oldFullPathsToRemove.push(sidecar.oldFullPathToRemove);
    }

    const changedFields: string[] = [];
    if (videoUpdateData) changedFields.push("video");
    if (kitChanged) changedFields.push("metadata");
    if (srtRes.changed) changedFields.push("subtitle");
    if (thumb9x16Res.changed) changedFields.push("thumbnail9x16");
    if (thumb16x9Res.changed) changedFields.push("thumbnail16x9");

    if (changedFields.length === 0) {
      unchanged += 1;
      results.push({ slug, videoId: video.id, status: "unchanged", changedFields: [] });
      continue;
    }

    try {
      await prisma.video.update({
        where: { id: video.id },
        data: {
          ...(videoUpdateData ?? {}),
          ...(kitChanged ? { importedKitJson: nextKit ? JSON.stringify(nextKit) : null } : {}),
          ...(srtRes.changed ? { subtitlePath: srtRes.nextRelPath } : {}),
          ...(thumb9x16Res.changed ? { thumbnail9x16Path: thumb9x16Res.nextRelPath } : {}),
          ...(thumb16x9Res.changed ? { thumbnail16x9Path: thumb16x9Res.nextRelPath } : {}),
        },
      });
    } catch (err) {
      console.error(`[importer] Failed to update video "${slug}":`, err);
      for (const orphanPath of newlyCopiedFullPaths) {
        try {
          fs.rmSync(/*turbopackIgnore: true*/ orphanPath, { force: true });
        } catch {
          // Best-effort cleanup
        }
      }
      results.push({ slug, videoId: video.id, status: "skipped", changedFields: [] });
      continue;
    }

    for (const oldPath of oldFullPathsToRemove) {
      try {
        fs.rmSync(/*turbopackIgnore: true*/ oldPath, { force: true });
      } catch {
        // Non-fatal cleanup error; DB already points at the new asset
      }
    }

    updated += 1;
    results.push({ slug, videoId: video.id, status: "updated", changedFields });
  }

  return {
    checked: videos.length,
    updated,
    unchanged,
    missing,
    results,
  };
}
