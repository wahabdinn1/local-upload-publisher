import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { revokeGoogleTokenBestEffort } from "@/lib/oauth/google";
import { revokeTikTokTokenBestEffort } from "@/lib/oauth/tiktok";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const account = await prisma.connectedAccount.findUnique({ where: { id } });
  if (!account) {
    return NextResponse.json({ error: "Connected account not found." }, { status: 404 });
  }

  if (account.platform === "YOUTUBE") {
    await revokeGoogleTokenBestEffort(account.refreshTokenCiphertext ?? account.tokenCiphertext);
  } else if (account.platform === "TIKTOK") {
    await revokeTikTokTokenBestEffort(account.tokenCiphertext);
  }

  await prisma.connectedAccount.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
