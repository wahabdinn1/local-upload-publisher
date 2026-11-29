import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { isValidPublicMediaBaseUrl } from "@/lib/http";
import { prisma } from "@/lib/prisma";

const DEFAULT_SETTINGS: Record<string, string> = {
  defaultYoutubeCategoryId: "27",
  enableInstagramTunnel: "false",
  enableAutoImportWatcher: "false",
  publicMediaBaseUrl: "",
};

const updateSettingsSchema = z.object({
  defaultYoutubeCategoryId: z.string().min(1).optional(),
  enableInstagramTunnel: z.enum(["true", "false"]).optional(),
  enableAutoImportWatcher: z.enum(["true", "false"]).optional(),
  publicMediaBaseUrl: z
    .string()
    .trim()
    .refine(isValidPublicMediaBaseUrl, {
      message: "Public Media Base URL must be empty or a public https:// URL.",
    })
    .optional(),
});

export async function GET() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const rows = await prisma.appSetting.findMany();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    settings[row.key] = row.value;
  }
  return NextResponse.json({ settings });
}

export async function PATCH(request: Request) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return NextResponse.json(
      { error: firstIssue || "Invalid settings payload." },
      { status: 400 }
    );
  }

  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined) as Array<
    [string, string]
  >;

  await prisma.$transaction(
    entries.map(([key, value]) =>
      prisma.appSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      })
    )
  );

  const rows = await prisma.appSetting.findMany();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    settings[row.key] = row.value;
  }
  return NextResponse.json({ settings });
}
