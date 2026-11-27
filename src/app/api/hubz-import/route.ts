import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import {
  importHubzProjects,
  refreshImportedHubzMetadata,
  scanHubzProjects,
} from "@/features/hubz-importer/scanner";

const importRequestSchema = z.object({
  slugs: z.array(z.string().min(1)).min(1),
});

const refreshRequestSchema = z.object({
  slugs: z.array(z.string().min(1)).optional(),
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
      { error: "Pilih minimal 1 proyek untuk diimpor.", details: parsed.error.flatten() },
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

  const summary = await refreshImportedHubzMetadata(parsed.data.slugs);
  return NextResponse.json(summary);
}
