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
import { safeJsonParse } from "@/lib/utils";
import {
  type HubzThumbnailVariant,
  ParsedHubzKit,
  parseHubzKitJson,
  parseHubzMetadataMarkdown,
} from "./parser";

export const HUBZ_ZERO_COPY_PREFIX = "hubz/";

export function isZeroCopyHubzStoragePath(storagePath: string): boolean {
  return storagePath.startsWith(HUBZ_ZERO_COPY_PREFIX);
}

export function buildZeroCopyStoragePath(slug: string): string {
  return `${HUBZ_ZERO_COPY_PREFIX}${slug}`;
}

export type ScannedHubzProject = {
  slug: string;
  season: string | null;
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

const INTERMEDIATE_MEDIA_PATTERN =
  /(?:^|[-_.])(raw|mixed|loudnorm|tmp|temp|draft|preview|test)(?:[-_.]|$)/i;

export function selectPrimaryMediaFile(
  candidates: Array<{ name: string; mtimeMs: number }>,
  slug: string,
  ext: ".mp4" | ".srt"
): string | null {
  if (candidates.length === 0) return null;
  const slugLower = slug.toLowerCase();
  const exactName = `${slugLower}${ext}`;

  const nonIntermediate = candidates.filter(
    (c) => !INTERMEDIATE_MEDIA_PATTERN.test(c.name.slice(0, -ext.length))
  );
  const pool = nonIntermediate.length > 0 ? nonIntermediate : candidates;

  const rank = (name: string): number => {
    const lower = name.toLowerCase();
    const stem = lower.slice(0, -ext.length);
    const matchesSlug =
      lower === exactName ||
      stem.startsWith(`${slugLower}-`) ||
      stem.startsWith(`${slugLower}_`) ||
      stem.startsWith(`${slugLower}.`);
    const isFinal = /(?:^|[-_.])final(?:[-_.]|$)/.test(stem);
    if (matchesSlug && (isFinal || lower === exactName)) return 3;
    if (matchesSlug) return 2;
    if (isFinal) return 1;
    return 0;
  };

  const sorted = [...pool].sort((a, b) => {
    const rankDiff = rank(b.name) - rank(a.name);
    if (rankDiff !== 0) return rankDiff;
    const mtimeDiff = b.mtimeMs - a.mtimeMs;
    if (mtimeDiff !== 0) return mtimeDiff;
    return b.name.localeCompare(a.name);
  });

  return sorted[0]?.name ?? null;
}

function findPrimaryMediaInDir(outDir: string, slug: string, ext: ".mp4" | ".srt"): string | null {
  if (!fs.existsSync(/*turbopackIgnore: true*/ outDir)) return null;
  let names: string[];
  try {
    names = fs
      .readdirSync(/*turbopackIgnore: true*/ outDir)
      .filter((f) => f.toLowerCase().endsWith(ext));
  } catch {
    return null;
  }
  if (names.length === 0) return null;

  const candidates: Array<{ name: string; mtimeMs: number }> = [];
  for (const name of names) {
    const full = path.join(/*turbopackIgnore: true*/ outDir, name);
    try {
      const stat = fs.statSync(/*turbopackIgnore: true*/ full);
      if (stat.isFile()) {
        candidates.push({ name, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // skip unreadable entry
    }
  }

  const chosen = selectPrimaryMediaFile(candidates, slug, ext);
  return chosen ? path.join(/*turbopackIgnore: true*/ outDir, chosen) : null;
}

function findPrimaryMp4(outDir: string, slug: string): string | null {
  return findPrimaryMediaInDir(outDir, slug, ".mp4");
}

function findPrimarySrt(outDir: string, slug: string): string | null {
  return findPrimaryMediaInDir(outDir, slug, ".srt");
}

function getProjectKitFileMtimeMs(publishingDir: string): number | null {
  for (const name of ["kit.json", "metadata.md"]) {
    const filePath = path.join(/*turbopackIgnore: true*/ publishingDir, name);
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ filePath)) {
        return fs.statSync(/*turbopackIgnore: true*/ filePath).mtimeMs;
      }
    } catch {
      // ignore stat failure
    }
  }
  return null;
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

const CANONICAL_THUMB_BETS: Array<{
  id: string;
  label: string;
  titleIndex: number;
  filenames: string[];
}> = [
  { id: "bet-a", label: "Bet A", titleIndex: 0, filenames: ["thumbnail-16x9.png"] },
  { id: "bet-b", label: "Bet B", titleIndex: 1, filenames: ["thumbnail-bet-b.png", "bet_b.png"] },
  { id: "bet-c", label: "Bet C", titleIndex: 2, filenames: ["thumbnail-bet-c.png", "bet_c.png"] },
];

function isSafeSingleBasename(name: string): boolean {
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    return false;
  }
  return path.basename(name) === name && /\.(png|jpe?g|webp)$/i.test(name);
}

/**
 * Discovers multi-thumbnail bet files inside a project's `publishing/` folder.
 * Supports canonical `thumbnail-16x9.png`, `thumbnail-bet-b.png` (`bet_b.png`),
 * `thumbnail-bet-c.png` (`bet_c.png`), plus explicit entries declared in
 * `kit.thumbnailVariants` (`{ id, label, file, hook, titleIndex }`).
 */
export function discoverPublishingThumbnailVariants(
  publishingDir: string,
  declaredVariants?: HubzThumbnailVariant[]
): Array<{
  id?: string;
  label: string;
  file: string;
  hook?: string;
  titleIndex?: number;
  fullPath: string;
}> {
  const discovered: Array<{
    id?: string;
    label: string;
    file: string;
    hook?: string;
    titleIndex?: number;
    fullPath: string;
  }> = [];
  const seen = new Set<string>();
  const seenIds = new Set<string>();

  const tryAdd = (meta: {
    id?: string;
    label: string;
    file: string;
    hook?: string;
    titleIndex?: number;
  }) => {
    if (!isSafeSingleBasename(meta.file)) return false;
    const key = meta.file.toLowerCase();
    if (seen.has(key)) return true;
    const fullPath = path.join(publishingDir, meta.file);
    if (!fs.existsSync(/*turbopackIgnore: true*/ fullPath)) return false;
    seen.add(key);
    if (meta.id?.trim()) seenIds.add(meta.id.trim().toLowerCase());
    discovered.push({
      ...(meta.id ? { id: meta.id } : {}),
      label: meta.label.trim() || meta.file,
      file: meta.file,
      ...(meta.hook ? { hook: meta.hook } : {}),
      ...(meta.titleIndex !== undefined ? { titleIndex: meta.titleIndex } : {}),
      fullPath,
    });
    return true;
  };

  if (Array.isArray(declaredVariants)) {
    for (const item of declaredVariants) {
      tryAdd({
        id: item.id,
        label: item.label,
        file: item.file,
        hook: item.hook,
        titleIndex: item.titleIndex,
      });
    }
  }

  for (const bet of CANONICAL_THUMB_BETS) {
    if (seenIds.has(bet.id)) continue;
    for (const candidate of bet.filenames) {
      if (
        tryAdd({
          id: bet.id,
          label: bet.label,
          file: candidate,
          titleIndex: bet.titleIndex,
        })
      ) {
        break;
      }
    }
  }

  return discovered;
}

export type DiscoveredHubzProject = {
  slug: string;
  season: string | null;
  projectDir: string;
  mp4Path: string;
};

/**
 * Discovers Hubz video project folders under each configured root, supporting both:
 * - flat layout:    <root>/<slug>/out/*.mp4
 * - grouped layout: <root>/<season>/<slug>/out/*.mp4 (e.g. projects/season-1/<ep>, projects/season-2/<ep>)
 */
export function discoverHubzProjectDirs(roots: string[]): DiscoveredHubzProject[] {
  const seenSlugs = new Set<string>();
  const discovered: DiscoveredHubzProject[] = [];

  for (const currentRoot of roots) {
    if (!fs.existsSync(/*turbopackIgnore: true*/ currentRoot)) continue;
    const entries = fs
      .readdirSync(/*turbopackIgnore: true*/ currentRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const directDir = path.join(currentRoot, entry.name);
      const directMp4 = findPrimaryMp4(path.join(directDir, "out"), entry.name);
      if (directMp4) {
        if (!seenSlugs.has(entry.name)) {
          seenSlugs.add(entry.name);
          discovered.push({
            slug: entry.name,
            season: null,
            projectDir: directDir,
            mp4Path: directMp4,
          });
        }
        continue;
      }

      let nestedEntries: fs.Dirent[];
      try {
        nestedEntries = fs
          .readdirSync(/*turbopackIgnore: true*/ directDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith("."))
          .sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        continue;
      }

      for (const nested of nestedEntries) {
        const slug = nested.name;
        if (seenSlugs.has(slug)) continue;
        const nestedDir = path.join(directDir, slug);
        const nestedMp4 = findPrimaryMp4(path.join(nestedDir, "out"), slug);
        if (!nestedMp4) continue;

        seenSlugs.add(slug);
        discovered.push({
          slug,
          season: entry.name,
          projectDir: nestedDir,
          mp4Path: nestedMp4,
        });
      }
    }
  }

  return discovered;
}

export function findHubzProjectDirBySlug(
  roots: string[],
  slug: string,
  opts?: { requireMp4?: boolean }
): string | null {
  if (!isValidProjectSlug(slug)) return null;
  const requireMp4 = Boolean(opts?.requireMp4);
  const matchesDir = (dir: string) => {
    if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) return false;
    try {
      if (!fs.statSync(/*turbopackIgnore: true*/ dir).isDirectory()) return false;
    } catch {
      return false;
    }
    return requireMp4 ? Boolean(findPrimaryMp4(path.join(dir, "out"), slug)) : true;
  };

  for (const currentRoot of roots) {
    if (!fs.existsSync(/*turbopackIgnore: true*/ currentRoot)) continue;
    const directDir = path.join(currentRoot, slug);
    if (matchesDir(directDir)) return directDir;

    let groupDirs: fs.Dirent[];
    try {
      groupDirs = fs
        .readdirSync(/*turbopackIgnore: true*/ currentRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }

    for (const group of groupDirs) {
      const nestedDir = path.join(currentRoot, group.name, slug);
      if (matchesDir(nestedDir)) return nestedDir;
    }
  }

  return null;
}

/**
 * Resolves a Video.storagePath (either zero-copy "hubz/<slug>" or MEDIA_ROOT-relative
 * "videos/<uuid>.mp4") to an absolute file path on disk within allowlisted roots.
 */
export function resolveVideoMediaFilePath(
  storagePath: string,
  sourceProjectSlug?: string | null,
  roots: string[] = getHubzProjectsRoots()
): string | null {
  if (isZeroCopyHubzStoragePath(storagePath)) {
    const slug = storagePath.slice(HUBZ_ZERO_COPY_PREFIX.length);
    const projectDir = findHubzProjectDirBySlug(roots, slug, { requireMp4: true });
    if (!projectDir) return null;
    return findPrimaryMp4(path.join(projectDir, "out"), slug);
  }

  const safePath = resolveSafeMediaPath(storagePath);
  if (fs.existsSync(/*turbopackIgnore: true*/ safePath)) {
    return safePath;
  }

  if (sourceProjectSlug) {
    const projectDir = findHubzProjectDirBySlug(roots, sourceProjectSlug, { requireMp4: true });
    if (projectDir) {
      const fallbackMp4 = findPrimaryMp4(path.join(projectDir, "out"), sourceProjectSlug);
      if (fallbackMp4) return fallbackMp4;
    }
  }

  return safePath;
}

export function getHubzSeasonMap(
  roots: string[] = getHubzProjectsRoots()
): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const item of discoverHubzProjectDirs(roots)) {
    map.set(item.slug, item.season);
  }
  return map;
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
    select: {
      id: true,
      sourceProjectSlug: true,
      sizeBytes: true,
      subtitlePath: true,
      thumbnail9x16Path: true,
      thumbnail16x9Path: true,
      importedKitJson: true,
      updatedAt: true,
    },
  });
  const importedBySlug = new Map(
    existingVideos
      .filter((v) => v.sourceProjectSlug)
      .map((v) => [v.sourceProjectSlug!, v])
  );

  const projects: ScannedHubzProject[] = [];

  for (const item of discoverHubzProjectDirs(existingRoots)) {
    const { slug, season, projectDir, mp4Path } = item;
    const importedRow = importedBySlug.get(slug);

    if (importedRow) {
      // Zero disk-parse fast path for already-imported projects
      const kit = safeJsonParse<ParsedHubzKit>(importedRow.importedKitJson);
      projects.push({
        slug,
        season,
        videoFileName: path.basename(mp4Path),
        videoSizeBytes: importedRow.sizeBytes,
        videoMtimeMs: importedRow.updatedAt.getTime(),
        hasSubtitle: Boolean(importedRow.subtitlePath),
        hasThumb9x16: Boolean(importedRow.thumbnail9x16Path),
        hasThumb16x9: Boolean(importedRow.thumbnail16x9Path),
        hasMetadata: Boolean(kit),
        kit,
        alreadyImported: true,
        importedVideoId: importedRow.id,
      });
      continue;
    }

    const outDir = path.join(projectDir, "out");
    const publishingDir = path.join(projectDir, "publishing");
    const srtPath = findPrimarySrt(outDir, slug);
    const thumb9x16 = path.join(publishingDir, "thumbnail-9x16.png");
    const thumb16x9 = path.join(publishingDir, "thumbnail-16x9.png");
    const kit = readProjectKit(publishingDir);
    const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Path);

    projects.push({
      slug,
      season,
      videoFileName: path.basename(mp4Path),
      videoSizeBytes: stat.size,
      videoMtimeMs: stat.mtimeMs,
      hasSubtitle: Boolean(srtPath),
      hasThumb9x16: fs.existsSync(thumb9x16),
      hasThumb16x9: fs.existsSync(thumb16x9),
      hasMetadata: Boolean(kit),
      kit,
      alreadyImported: false,
      importedVideoId: null,
    });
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

  let unimported = 0;
  for (const item of discoverHubzProjectDirs(roots)) {
    if (!importedSlugs.has(item.slug)) {
      unimported += 1;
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

    const projectDir = findHubzProjectDirBySlug(roots, slug, { requireMp4: true });
    if (!projectDir) {
      imported.push({ slug, videoId: "", status: "error", message: "No MP4 found in out/" });
      continue;
    }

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
      // Zero-copy MP4: stream & upload directly from the original Hubz project folder
      const storagePath = buildZeroCopyStoragePath(slug);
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
      let importedKit: ParsedHubzKit | null = kit;
      if (importedKit) {
        const discoveredThumbs = discoverPublishingThumbnailVariants(
          publishingDir,
          importedKit.thumbnailVariants
        );
        if (discoveredThumbs.length > 0) {
          const importedVariants: HubzThumbnailVariant[] = discoveredThumbs.map((item) => {
            const isPrimary16x9 =
              item.file.toLowerCase() === "thumbnail-16x9.png" && Boolean(thumbnail16x9Path);
            const relPath = isPrimary16x9
              ? thumbnail16x9Path!
              : copyTracked(
                  item.fullPath,
                  "thumbnails",
                  path.extname(item.file).toLowerCase() || ".png"
                );
            return {
              ...(item.id ? { id: item.id } : {}),
              label: item.label,
              file: item.file,
              ...(item.hook ? { hook: item.hook } : {}),
              ...(item.titleIndex !== undefined ? { titleIndex: item.titleIndex } : {}),
              path: relPath,
            };
          });
          importedKit = { ...importedKit, thumbnailVariants: importedVariants };
        }
      }
      const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Path);

      const video = await prisma.video.create({
        data: {
          sourceProjectSlug: slug,
          originalName: path.basename(mp4Path),
          storedName: path.basename(mp4Path),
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
          importedKitJson: importedKit ? JSON.stringify(importedKit) : null,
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
      storedName: true,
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

  const discoveredBySlug = new Map(
    discoverHubzProjectDirs(roots).map((item) => [item.slug, item])
  );
  const results: RefreshMetadataItemResult[] = [];
  let updated = 0;
  let unchanged = 0;
  let missing = 0;

  for (const video of videos) {
    const slug = video.sourceProjectSlug;
    if (!slug || !isValidProjectSlug(slug)) continue;

    const discovered = discoveredBySlug.get(slug);
    const projectDir = discovered?.projectDir ?? findHubzProjectDirBySlug(roots, slug);
    if (!projectDir) {
      missing += 1;
      results.push({ slug, videoId: video.id, status: "missing", changedFields: [] });
      continue;
    }

    const outDir = path.join(projectDir, "out");
    const publishingDir = path.join(projectDir, "publishing");

    const kitFileMtimeMs = skipUnchangedMtime ? getProjectKitFileMtimeMs(publishingDir) : null;
    const skipKitParse =
      skipUnchangedMtime &&
      Boolean(video.importedKitJson) &&
      kitFileMtimeMs !== null &&
      kitFileMtimeMs <= video.updatedAt.getTime();
    const nextKit = skipKitParse ? null : readProjectKit(publishingDir);

    const mp4Src = discovered?.mp4Path ?? findPrimaryMp4(outDir, slug);
    const hasProcessingJob = video.jobs.length > 0;
    let videoUpdateData: Record<string, unknown> | null = null;
    const newlyCopiedFullPaths: string[] = [];
    const oldFullPathsToRemove: string[] = [];

    if (mp4Src && !hasProcessingJob) {
      try {
        const stat = fs.statSync(/*turbopackIgnore: true*/ mp4Src);
        const isStable = minStabilityMs <= 0 || nowMs - stat.mtimeMs >= minStabilityMs;
        if (stat.size > 0 && isStable) {
          const isZeroCopy = isZeroCopyHubzStoragePath(video.storagePath);
          let legacyCopyPath: string | null = null;
          let existingFileExists = isZeroCopy;
          if (!isZeroCopy) {
            try {
              legacyCopyPath = resolveSafeMediaPath(video.storagePath);
              existingFileExists = fs.existsSync(/*turbopackIgnore: true*/ legacyCopyPath);
            } catch {
              existingFileExists = false;
            }
          }

          const unchangedByStat =
            skipUnchangedMtime &&
            existingFileExists &&
            path.basename(mp4Src) === video.storedName &&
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
                const nextStoragePath = buildZeroCopyStoragePath(slug);
                videoUpdateData = {
                  originalName: path.basename(mp4Src),
                  storedName: path.basename(mp4Src),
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
                if (legacyCopyPath && existingFileExists) {
                  oldFullPathsToRemove.push(legacyCopyPath);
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

    let existingParsedKit: ParsedHubzKit | null = null;
    if (video.importedKitJson) {
      try {
        existingParsedKit = parseHubzKitJson(video.importedKitJson);
      } catch {
        existingParsedKit = null;
      }
    }
    const baseKit: ParsedHubzKit | null = skipKitParse ? existingParsedKit : nextKit;
    const prevVariantsByFilename = new Map<string, string>();
    for (const prev of existingParsedKit?.thumbnailVariants ?? []) {
      if (prev.file && prev.path) {
        prevVariantsByFilename.set(prev.file.toLowerCase(), prev.path);
      }
    }

    let finalKit: ParsedHubzKit | null = baseKit;
    let thumbVariantsChanged = false;
    if (!hasProcessingJob && baseKit) {
      const discoveredThumbs = discoverPublishingThumbnailVariants(
        publishingDir,
        baseKit.thumbnailVariants
      );
      const nextVariants: HubzThumbnailVariant[] = [];
      const keptRelPaths = new Set<string>();
      if (thumb16x9Res.nextRelPath) keptRelPaths.add(thumb16x9Res.nextRelPath);
      if (thumb9x16Res.nextRelPath) keptRelPaths.add(thumb9x16Res.nextRelPath);

      for (const item of discoveredThumbs) {
        const isPrimary16x9 =
          item.file.toLowerCase() === "thumbnail-16x9.png" &&
          Boolean(thumb16x9Res.nextRelPath);
        if (isPrimary16x9) {
          nextVariants.push({
            ...(item.id ? { id: item.id } : {}),
            label: item.label,
            file: item.file,
            ...(item.hook ? { hook: item.hook } : {}),
            ...(item.titleIndex !== undefined ? { titleIndex: item.titleIndex } : {}),
            path: thumb16x9Res.nextRelPath!,
          });
          keptRelPaths.add(thumb16x9Res.nextRelPath!);
          continue;
        }
        const prevRel = prevVariantsByFilename.get(item.file.toLowerCase()) ?? null;
        const ext = path.extname(item.file).toLowerCase() || ".png";
        const res = await prepareReplacedAssetIfChanged(
          item.fullPath,
          prevRel,
          "thumbnails",
          ext,
          sidecarOpts
        );
        if (res.newFullPath) newlyCopiedFullPaths.push(res.newFullPath);
        if (res.oldFullPathToRemove) oldFullPathsToRemove.push(res.oldFullPathToRemove);
        if (res.changed) thumbVariantsChanged = true;
        if (res.nextRelPath) {
          keptRelPaths.add(res.nextRelPath);
          nextVariants.push({
            ...(item.id ? { id: item.id } : {}),
            label: item.label,
            file: item.file,
            ...(item.hook ? { hook: item.hook } : {}),
            ...(item.titleIndex !== undefined ? { titleIndex: item.titleIndex } : {}),
            path: res.nextRelPath,
          });
        }
      }

      for (const prevRel of prevVariantsByFilename.values()) {
        if (!keptRelPaths.has(prevRel)) {
          try {
            const oldFull = resolveSafeMediaPath(prevRel);
            if (fs.existsSync(/*turbopackIgnore: true*/ oldFull)) {
              oldFullPathsToRemove.push(oldFull);
            }
          } catch {
            // ignore invalid stored path
          }
        }
      }

      finalKit = { ...baseKit, thumbnailVariants: nextVariants };
    }

    const effectiveKitChanged = hasHubzKitChanged(video.importedKitJson, finalKit);

    const changedFields: string[] = [];
    if (videoUpdateData) changedFields.push("video");
    if (effectiveKitChanged) changedFields.push("metadata");
    if (srtRes.changed) changedFields.push("subtitle");
    if (thumb9x16Res.changed) changedFields.push("thumbnail9x16");
    if (thumb16x9Res.changed || thumbVariantsChanged) changedFields.push("thumbnail16x9");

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
          ...(effectiveKitChanged
            ? { importedKitJson: finalKit ? JSON.stringify(finalKit) : null }
            : {}),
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

/**
 * Converts legacy Hubz-imported Video rows (which previously copied MP4s into
 * media/videos/) to zero-copy "hubz/<slug>" paths and removes the redundant
 * local MP4 copies once verified against the source folder.
 */
export async function reclaimDuplicateHubzMedia(): Promise<{
  converted: number;
  bytesFreed: number;
  skipped: number;
}> {
  const roots = getHubzProjectsRoots();
  const discoveredBySlug = new Map(
    discoverHubzProjectDirs(roots).map((item) => [item.slug, item])
  );

  const legacyVideos = await prisma.video.findMany({
    where: {
      sourceProjectSlug: { not: null },
      storagePath: { startsWith: "videos/" },
    },
    select: {
      id: true,
      sourceProjectSlug: true,
      storagePath: true,
      jobs: {
        where: { status: "PROCESSING" },
        select: { id: true },
        take: 1,
      },
    },
  });

  let converted = 0;
  let bytesFreed = 0;
  let skipped = 0;

  for (const video of legacyVideos) {
    const slug = video.sourceProjectSlug;
    if (!slug || !isValidProjectSlug(slug) || video.jobs.length > 0) {
      skipped += 1;
      continue;
    }

    const discovered = discoveredBySlug.get(slug);
    if (!discovered?.mp4Path || !fs.existsSync(/*turbopackIgnore: true*/ discovered.mp4Path)) {
      skipped += 1;
      continue;
    }

    let legacyFullPath: string;
    try {
      legacyFullPath = resolveSafeMediaPath(video.storagePath);
    } catch {
      skipped += 1;
      continue;
    }

    await prisma.video.update({
      where: { id: video.id },
      data: {
        storagePath: buildZeroCopyStoragePath(slug),
        storedName: path.basename(discovered.mp4Path),
      },
    });

    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ legacyFullPath)) {
        const stat = fs.statSync(/*turbopackIgnore: true*/ legacyFullPath);
        fs.rmSync(/*turbopackIgnore: true*/ legacyFullPath, { force: true });
        bytesFreed += stat.size;
      }
    } catch {
      // Non-fatal; DB already points at zero-copy path
    }
    converted += 1;
  }

  return { converted, bytesFreed, skipped };
}
