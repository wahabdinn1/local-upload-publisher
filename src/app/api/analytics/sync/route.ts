import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { syncAllPublishedMetrics } from "@/server/analytics/sync";

export async function POST(req: NextRequest) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { videoId?: unknown };
  const videoId =
    typeof body.videoId === "string" && body.videoId.trim().length > 0
      ? body.videoId.trim()
      : undefined;

  try {
    const summary = await syncAllPublishedMetrics({ videoId });
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to sync analytics metrics.",
      },
      { status: 500 }
    );
  }
}
