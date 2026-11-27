import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { syncAllPublishedMetrics } from "@/server/analytics/sync";

export async function POST() {
  const authed = await isAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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
