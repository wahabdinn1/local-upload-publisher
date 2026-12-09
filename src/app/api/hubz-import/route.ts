import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import {
  importHubzProjects,
  reclaimDuplicateHubzMedia,
  refreshImportedHubzMetadata,
  scanHubzProjects,
} from "@/features/hubz-importer/scanner";

const importRequestSchema = z.object({
  slugs: z.array(z.string().min(1)).min(1),
});

const refreshRequestSchema = z.object({
  slugs: z.array(z.string().min(1)).optional(),
  action: z.enum(["refresh", "reclaim-duplicates", "sync-all"]).optional(),
});

export async function GET() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const result = await scanHubzProjects();
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const parsed = importRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Select at least 1 project to import.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const results = await importHubzProjects(parsed.data.slugs);
  return NextResponse.json({ results });
}

export async function PATCH(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const body = await request.json().catch(() => ({}));
  const parsed = refreshRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid metadata refresh payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.action === "reclaim-duplicates") {
    const result = await reclaimDuplicateHubzMedia();
    return NextResponse.json(result);
  }

  if (parsed.data.action === "sync-all") {
    const scan = await scanHubzProjects();
    const unimportedSlugs = scan.projects
      .filter((p) => !p.alreadyImported)
      .map((p) => p.slug);
    let imported = 0;
    let importErrors = 0;
    if (unimportedSlugs.length > 0) {
      const importResults = await importHubzProjects(unimportedSlugs);
      imported = importResults.filter((r) => r.status === "imported").length;
      importErrors = importResults.filter((r) => r.status === "error").length;
    }
    const refreshSummary = await refreshImportedHubzMetadata(undefined, {
      skipUnchangedMtime: true,
    });
    return NextResponse.json({
      imported,
      importErrors,
      updated: refreshSummary.updated,
      checked: refreshSummary.checked,
      missing: refreshSummary.missing,
    });
  }

  const isBulkSync = !parsed.data.slugs || parsed.data.slugs.length === 0;
  const summary = await refreshImportedHubzMetadata(parsed.data.slugs, {
    skipUnchangedMtime: isBulkSync,
  });
  return NextResponse.json(summary);
}
