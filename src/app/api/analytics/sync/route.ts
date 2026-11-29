import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { syncAllPublishedMetrics } from "@/server/analytics/sync";

export async function POST() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  try {
    const summary = await syncAllPublishedMetrics();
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
