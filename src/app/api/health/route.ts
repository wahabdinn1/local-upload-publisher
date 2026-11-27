import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const [videoCount, jobCount, heartbeat] = await Promise.all([
      prisma.video.count(),
      prisma.publishJob.count(),
      prisma.workerHeartbeat.findUnique({ where: { id: "primary" } }),
    ]);

    const workerOnline = heartbeat
      ? Date.now() - heartbeat.lastSeenAt.getTime() < 30_000
      : false;

    return NextResponse.json({
      ok: true,
      videoCount,
      jobCount,
      worker: {
        online: workerOnline,
        status: heartbeat?.status ?? "STOPPED",
        lastSeenAt: heartbeat?.lastSeenAt?.toISOString() ?? null,
        processedCount: heartbeat?.processedCount ?? 0,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Database error" },
      { status: 500 }
    );
  }
}
