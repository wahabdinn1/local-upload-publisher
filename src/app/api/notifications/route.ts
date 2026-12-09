import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { loadActionableNotifications } from "@/server/notifications";

export async function GET() {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const payload = await loadActionableNotifications();
  return NextResponse.json(payload);
}
