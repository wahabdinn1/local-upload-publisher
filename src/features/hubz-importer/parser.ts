import { z } from "zod";

export const hubzThumbnailVariantSchema = z
  .object({
    id: z.string().optional(),
    label: z.string().min(1),
    file: z.string().min(1).optional(),
    filename: z.string().min(1).optional(),
    hook: z.string().optional(),
    titleIndex: z.number().int().min(0).optional(),
    path: z.string().optional(),
  })
  .transform((val) => {
    const resolvedFile = (val.file ?? val.filename ?? "").trim();
    return {
      ...(val.id ? { id: val.id } : {}),
      label: val.label,
      file: resolvedFile,
      ...(val.hook ? { hook: val.hook } : {}),
      ...(val.titleIndex !== undefined ? { titleIndex: val.titleIndex } : {}),
      ...(val.path ? { path: val.path } : {}),
    };
  })
  .refine((val) => val.file.length > 0, {
    message: "Thumbnail variant requires a non-empty file name",
  });

export type HubzThumbnailVariant = z.infer<typeof hubzThumbnailVariantSchema>;

export const parsedHubzKitSchema = z.object({
  projectTitle: z.string().default(""),
  niche: z.string().default(""),
  language: z.string().default("id"),
  titleVariants: z.array(z.string()).default([]),
  thumbnailVariants: z.array(hubzThumbnailVariantSchema).default([]),
  youtubeCaption: z.string().default(""),
  youtubeHashtags: z.array(z.string()).default([]),
  facebookCaption: z.string().default(""),
  facebookHashtags: z.array(z.string()).default([]),
  instagramCaption: z.string().default(""),
  instagramHashtags: z.array(z.string()).default([]),
  tiktokCaption: z.string().default(""),
  tiktokHashtags: z.array(z.string()).default([]),
  socialCaption: z.string().default(""),
  socialHashtags: z.array(z.string()).default([]),
  youtubeTags: z.array(z.string()).default([]),
  attributionText: z.string().default(""),
  pinnedComment: z.string().default(""),
});

export type ParsedHubzKit = z.infer<typeof parsedHubzKitSchema>;

function extractHashtags(text: string): string[] {
  const matches = text.match(/#[A-Za-z0-9_]+/g) ?? [];
  return Array.from(new Set(matches));
}

function stripTrailingHashtagLine(block: string): { body: string; hashtags: string[] } {
  const lines = block.trim().split(/\r?\n/);
  const hashtags = extractHashtags(block);
  // Keep full block intact as caption (social platforms read hashtags inside caption),
  // while also exposing extracted hashtags cleanly for metadata.
  return {
    body: lines.join("\n").trim(),
    hashtags,
  };
}

function extractCodeBlockAfterHeading(markdown: string, headingRegex: RegExp): string {
  const match = headingRegex.exec(markdown);
  if (!match) return "";
  const rest = markdown.slice(match.index + match[0].length);
  // Stop if we hit another heading of same or higher level before the code block
  const nextHeading = rest.search(/\r?\n#{1,3}\s+/);
  const section = nextHeading >= 0 ? rest.slice(0, nextHeading) : rest;
  const codeMatch = section.match(/```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/);
  return codeMatch ? codeMatch[1].trim() : "";
}

export function parseHubzMetadataMarkdown(markdown: string): ParsedHubzKit {
  const titleLine = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "";
  const projectTitle = titleLine.replace(/^Publishing Kit\s*[:—–-]\s*/i, "").trim();
  const niche = markdown.match(/\*\*Niche:\*\*\s*(.+)$/m)?.[1]?.trim() ?? "";
  const langRaw =
    markdown.match(/\*\*(?:Bahasa publikasi|Publishing language):\*\*\s*(.+)$/m)?.[1]?.trim() ??
    "";
  const language = /english/i.test(langRaw) ? "en" : "id";

  // Extract title variants from:
  // 1) Explicit "### YouTube Shorts (Judul Terpilih ...)" code block (ep06/ep07+ format)
  // 2) Top candidates list under "yt-package" in "## 2." (ep06/ep07+ format)
  // 3) Numbered variants list in "## 3." (ep01-ep05 / legacy format)
  const titleVariants: string[] = [];
  const pushTitle = (candidate: string) => {
    const clean = candidate.trim();
    if (clean && !titleVariants.includes(clean)) {
      titleVariants.push(clean);
    }
  };

  const explicitYtTitle = extractCodeBlockAfterHeading(
    markdown,
    /###\s+YouTube Shorts[^\r\n]*(?:Judul|\(Judul\b)[^\r\n]*/i
  );
  if (explicitYtTitle) {
    // One title variant per line inside the single ```text block.
    for (const line of explicitYtTitle.split(/\r?\n/)) pushTitle(line);
  }

  const ytPackageMatch = markdown.match(
    /^\s*-\s+\*\*`yt-package`[^\r\n]*\r?\n((?:\s+\d+\.\s+[^\r\n]*\r?\n?)+)/im
  );
  if (ytPackageMatch) {
    for (const line of ytPackageMatch[1].split(/\r?\n/)) {
      if (!/^\s*\d+\.\s+/.test(line)) continue;
      const withoutPrefix = line
        .replace(/^\s*\d+\.\s+/, "")
        .replace(/^(?:\*\*[^*]+\*\*|[^:`]+)\s*:\s*/, "")
        .trim();
      const backtickMatch = withoutPrefix.match(/^`([^`]+)`/);
      if (backtickMatch) {
        pushTitle(backtickMatch[1]);
      }
    }
  }

  const titleSectionMatch = markdown.match(
    /##\s+3\.[^\r\n]*\r?\n([\s\S]*?)(?=\r?\n---|\r?\n##\s+4\.)/
  );
  if (titleSectionMatch) {
    // Strip fenced code blocks so numbered lines inside captions are never misread as titles
    const withoutCodeBlocks = titleSectionMatch[1].replace(/```[\s\S]*?```/g, "");
    const lines = withoutCodeBlocks.split(/\r?\n/);
    for (const line of lines) {
      if (!/^\s*\d+\.\s+/.test(line)) continue;
      // Strip leading "1. **Label (`note`):** " before reading backticked or plain title
      const withoutPrefix = line
        .replace(/^\s*\d+\.\s+/, "")
        .replace(/^\*\*[^*]+\*\*\s*:?\s*/, "")
        .trim();
      if (!withoutPrefix) continue;

      const backtickMatch = withoutPrefix.match(/^`([^`]+)`/);
      if (backtickMatch) {
        pushTitle(backtickMatch[1]);
        continue;
      }
      pushTitle(withoutPrefix);
    }
  }

  const ytBlock =
    extractCodeBlockAfterHeading(
      markdown,
      /###\s+YouTube Shorts[^\r\n]*(?:Deskripsi|Description)[^\r\n]*/i
    ) ||
    extractCodeBlockAfterHeading(
      markdown,
      /###\s+YouTube Shorts(?![^\r\n]*(?:Judul\s+Terpilih|\(Judul\b))[^\r\n]*/i
    );
  const sharedSocialBlock = extractCodeBlockAfterHeading(
    markdown,
    /###\s+TikTok\s*\/\s*Instagram Reels[^\r\n]*/i
  );
  const igBlock =
    extractCodeBlockAfterHeading(markdown, /###\s+Instagram(?:\s+Reels)?[^\r\n]*/i) ||
    sharedSocialBlock;
  const ttBlock =
    extractCodeBlockAfterHeading(
      markdown,
      /###\s+TikTok(?!\s*\/\s*Instagram)[^\r\n]*/i
    ) ||
    sharedSocialBlock ||
    igBlock;
  const fbBlock =
    extractCodeBlockAfterHeading(
      markdown,
      /###\s+Facebook(?:\s+Page\s*\/\s*Reels|\s+Reels|\s+Page)[^\r\n]*/i
    ) ||
    sharedSocialBlock ||
    igBlock;
  const socialBlock = sharedSocialBlock || igBlock || ttBlock || fbBlock;
  const attributionText = extractCodeBlockAfterHeading(
    markdown,
    /###\s+Atribusi Audio Wajib[^\r\n]*/i
  );

  // Extract YouTube backend tags (Indonesian or English kit format)
  const tagsMatch = markdown.match(
    /\*\*(?:Tags backend YouTube Studio|YouTube Studio Tags)[^\r\n]*\r?\n\s*`([^`]+)`/i
  );
  const youtubeTags = tagsMatch
    ? tagsMatch[1]
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  // Extract Pinned Comment blockquote regardless of section number (## 4., ## 5., or ## Pinned Comment)
  const pinnedSectionMatch = markdown.match(
    /(?:^|\r?\n)##\s+(?:\d+\.\s+)?Pinned Comment[^\r\n]*\r?\n([\s\S]*?)(?=\r?\n---|\r?\n##\s+|$)/i
  );
  let pinnedComment = "";
  if (pinnedSectionMatch) {
    pinnedComment = pinnedSectionMatch[1]
      .split(/\r?\n/)
      .filter((l) => l.trim().startsWith(">"))
      .map((l) => l.replace(/^\s*>\s?/, ""))
      .join("\n")
      .trim();
  }

  const yt = stripTrailingHashtagLine(ytBlock);
  const fb = stripTrailingHashtagLine(fbBlock);
  const ig = stripTrailingHashtagLine(igBlock);
  const tt = stripTrailingHashtagLine(ttBlock);
  const social = stripTrailingHashtagLine(socialBlock);

  return parsedHubzKitSchema.parse({
    projectTitle,
    niche,
    language,
    titleVariants,
    youtubeCaption: yt.body,
    youtubeHashtags: yt.hashtags,
    facebookCaption: fb.body,
    facebookHashtags: fb.hashtags,
    instagramCaption: ig.body,
    instagramHashtags: ig.hashtags,
    tiktokCaption: tt.body,
    tiktokHashtags: tt.hashtags,
    socialCaption: social.body,
    socialHashtags: social.hashtags,
    youtubeTags,
    attributionText,
    pinnedComment,
  });
}

export function parseHubzKitJson(jsonText: string): ParsedHubzKit {
  const parsed = JSON.parse(jsonText);
  return parsedHubzKitSchema.parse(parsed);
}

/**
 * Lists all deduplicated relative thumbnail paths owned by a video (primary
 * 16:9 / 9:16 thumbnails plus any imported `kit.thumbnailVariants[].path`).
 */
export function listAllowedThumbnailRelPaths(video: {
  thumbnail16x9Path?: string | null;
  thumbnail9x16Path?: string | null;
  importedKitJson?: string | null;
}): string[] {
  const allowed = new Set<string>();
  if (video.thumbnail16x9Path) allowed.add(video.thumbnail16x9Path);
  if (video.thumbnail9x16Path) allowed.add(video.thumbnail9x16Path);

  if (video.importedKitJson) {
    try {
      const parsed = JSON.parse(video.importedKitJson) as {
        thumbnailVariants?: Array<{ path?: unknown }>;
      };
      if (Array.isArray(parsed?.thumbnailVariants)) {
        for (const item of parsed.thumbnailVariants) {
          if (typeof item?.path === "string" && item.path.trim()) {
            allowed.add(item.path.trim());
          }
        }
      }
    } catch {
      // Ignore malformed kit JSON; fall back to primary thumbnails only
    }
  }

  return Array.from(allowed);
}

/**
 * Validates that a requested relative thumbnail path actually belongs to the
 * given video (either its primary 16:9 / 9:16 thumbnail or one of its imported
 * kit `thumbnailVariants`). Returns the validated relative path or `null`.
 */
export function resolveAllowedThumbnailRelPath(
  video: {
    thumbnail16x9Path?: string | null;
    thumbnail9x16Path?: string | null;
    importedKitJson?: string | null;
  },
  requestedRelPath: unknown
): string | null {
  if (typeof requestedRelPath !== "string") return null;
  const trimmed = requestedRelPath.trim();
  if (!trimmed) return null;
  return listAllowedThumbnailRelPaths(video).includes(trimmed) ? trimmed : null;
}
