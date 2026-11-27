import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { syncFacebookScheduledJobs } from "@/server/platforms/facebook";
import { syncYouTubeScheduledJobs } from "@/server/platforms/youtube";

export async function POST() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  try {
    const [yt, fb] = await Promise.all([
      syncYouTubeScheduledJobs(),
      syncFacebookScheduledJobs(),
    ]);
    return NextResponse.json({
      ok: true,
      checked: yt.checked + fb.checked,
      updatedToPublished: yt.updatedToPublished + fb.updatedToPublished,
      byPlatform: { youtube: yt, facebook: fb },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to sync status from connected platforms.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
