export function sanitizeYouTubeTags(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  const clean: string[] = [];
  let totalChars = 0;
  for (const item of rawTags) {
    if (typeof item !== "string") continue;
    const tag = item.trim().replace(/[<>]/g, "");
    if (!tag) continue;
    // YouTube counts commas/quotes roughly; reserve +2 chars per tag for safety within 500-char cap.
    const nextCost = totalChars + tag.length + (clean.length > 0 ? 2 : 0);
    if (nextCost > 480) break;
    clean.push(tag);
    totalChars = nextCost;
  }
  return clean;
}
