import { AppSidebar } from "@/components/app-sidebar";
import { TopbarActions } from "@/components/topbar-actions";
import { WibClock } from "@/components/wib-clock";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { requirePageAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isTimestampRecent } from "@/lib/time";
import { loadActionableNotifications } from "@/server/notifications";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requirePageAuth();

  const [heartbeat, libraryCount, queueCount, historyCount, accountsCount, initialNotifications] =
    await Promise.all([
      prisma.workerHeartbeat.findUnique({ where: { id: "primary" } }).catch(() => null),
      prisma.video.count().catch(() => 0),
      prisma.publishJob
        .count({
          where: {
            status: {
              in: [
                "SCHEDULED",
                "READY",
                "PROCESSING",
                "RETRY_WAIT",
                "PLATFORM_SCHEDULED",
                "ACTION_REQUIRED",
              ],
            },
          },
        })
        .catch(() => 0),
      prisma.publishJob
        .count({ where: { status: { in: ["PUBLISHED", "FAILED"] } } })
        .catch(() => 0),
      prisma.connectedAccount.count({ where: { status: "CONNECTED" } }).catch(() => 0),
      loadActionableNotifications().catch(() => ({
        totalCount: 0,
        items: [],
        generatedAt: new Date().toISOString(),
      })),
    ]);
  const workerOnline = isTimestampRecent(heartbeat?.lastSeenAt);

  return (
    <SidebarProvider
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
          accounts: accountsCount,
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
              <span
                className={
                  workerOnline
                    ? "pill-success shrink-0 whitespace-nowrap rounded-base px-2.5 py-0.5 font-bold"
                    : "pill-neutral shrink-0 whitespace-nowrap rounded-base px-2.5 py-0.5 font-bold"
                }
              >
                <span className="sm:hidden">{workerOnline ? "Online" : "Standby"}</span>
                <span className="hidden sm:inline">
                  {workerOnline ? "Worker online" : "Worker standby"}
                </span>
              </span>
              <WibClock />
            </div>
          </div>

          <TopbarActions initialNotifications={initialNotifications} />
        </header>

        <main id="main-content" className="min-w-0 w-full max-w-[1400px] mx-auto px-4 py-6 sm:px-6 lg:px-7 lg:py-8">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
