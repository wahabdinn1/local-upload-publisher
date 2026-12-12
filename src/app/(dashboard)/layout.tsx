import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app-sidebar";
import { TopbarActions } from "@/components/topbar-actions";
import { WibClock } from "@/components/wib-clock";
import { WorkerStatusPill } from "@/components/worker-status-pill";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { requirePageAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isTimestampRecent } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requirePageAuth();

  const now = new Date();
  const [cookieStore, heartbeat, libraryCount, queueCount, historyCount, accounts] =
    await Promise.all([
      cookies(),
      prisma.workerHeartbeat.findUnique({ where: { id: "primary" } }).catch(() => null),
      prisma.video.count().catch(() => 0),
      prisma.publishJob
        .count({
          where: {
            // Queue badge = upcoming/attention work only; FAILED lives in History.
            status: { in: ["SCHEDULED", "PLATFORM_SCHEDULED", "READY", "ACTION_REQUIRED"] },
          },
        })
        .catch(() => 0),
      prisma.publishJob
        .count({
          where: {
            status: { in: ["PUBLISHED", "PLATFORM_SCHEDULED", "FAILED", "CANCELLED"] },
          },
        })
        .catch(() => 0),
      prisma.connectedAccount
        .findMany({
          select: { status: true, expiresAt: true, refreshTokenCiphertext: true },
        })
        .catch(() => []),
    ]);

  const defaultSidebarOpen = cookieStore.get("sidebar_state")?.value !== "false";
  const workerOnline = isTimestampRecent(heartbeat?.lastSeenAt);
  const accountsWarning = accounts.some(
    (a) =>
      a.status !== "CONNECTED" ||
      (a.expiresAt !== null && a.expiresAt < now && !a.refreshTokenCiphertext)
  );

  return (
    <SidebarProvider
      defaultOpen={defaultSidebarOpen}
      style={
        {
          "--sidebar-width": "16rem",
          "--sidebar-width-icon": "4.5rem",
        } as React.CSSProperties
      }
    >
      <AppSidebar
        counts={{
          library: libraryCount,
          queue: queueCount,
          history: historyCount,
          accounts: accounts.length,
          accountsWarning,
        }}
      />
      <SidebarInset className="bg-background">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-base focus:border-2 focus:border-border focus:bg-main focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-main-foreground focus:shadow-shadow"
        >
          Skip to main content
        </a>
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b-2 border-border bg-secondary-background px-3 sm:px-4 md:px-7">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <SidebarTrigger className="shrink-0 cursor-pointer md:hidden" />
            <div role="status" className="flex min-w-0 items-center gap-2.5 text-xs">
              <WorkerStatusPill initialOnline={workerOnline} />
              <WibClock />
            </div>
          </div>

          <TopbarActions />
        </header>

        <main id="main-content" className="min-w-0 w-full max-w-[1400px] mx-auto px-4 py-6 sm:px-6 lg:px-7 lg:py-8">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
