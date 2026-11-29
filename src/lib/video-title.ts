import type { ParsedHubzKit } from "@/features/hubz-importer/parser";

export function parseKitTitleFromMetadataJson(metadataJson?: string | null): string | null {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson) as Partial<ParsedHubzKit> | null;
    const candidate = parsed?.titleVariants?.[0] || parsed?.projectTitle || null;
    return candidate && candidate.trim() ? candidate.trim() : null;
  } catch {
    return null;
  }
}

export function resolveVideoDisplayTitle(opts: {
  jobTitle?: string | null;
  metadataJson?: string | null;
  sourceProjectSlug?: string | null;
  originalName?: string | null;
}): string {
  const slug = opts.sourceProjectSlug?.trim() || null;
  const rawJobTitle = opts.jobTitle?.trim() || null;
  if (rawJobTitle && rawJobTitle !== slug) {
    return rawJobTitle;
  }
  const kitTitle = parseKitTitleFromMetadataJson(opts.metadataJson);
  if (kitTitle) {
    return kitTitle;
  }
  return rawJobTitle || slug || opts.originalName?.trim() || "Untitled video";
}
