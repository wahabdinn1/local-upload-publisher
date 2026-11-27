import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const DEFAULT_SETTINGS: Record<string, string> = {
  defaultTimezone: "Asia/Jakarta",
  defaultYoutubeCategoryId: "27",
  defaultYoutubeLanguage: "id",
  facebookOver90sDefaultBehavior: "FALLBACK_PAGE_VIDEO",
  enableInstagramTunnel: "false",
  enableAutoImportWatcher: "false",
  publicMediaBaseUrl: "",
};

const updateSettingsSchema = z.object({
  defaultTimezone: z.string().min(1).optional(),
  defaultYoutubeCategoryId: z.string().min(1).optional(),
  defaultYoutubeLanguage: z.string().min(1).optional(),
  facebookOver90sDefaultBehavior: z
    .enum(["FALLBACK_PAGE_VIDEO", "PROMPT", "TRIM_TO_90S"])
    .optional(),
  enableInstagramTunnel: z.enum(["true", "false"]).optional(),
  enableAutoImportWatcher: z.enum(["true", "false"]).optional(),
  publicMediaBaseUrl: z.string().optional(),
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
    return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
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
