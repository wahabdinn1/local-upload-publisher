"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  BarChart3,
  CalendarDays,
  Clock,
  Film,
  History,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Settings,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const NAV_PRIMARY = [
  { title: "Overview", href: "/", icon: LayoutDashboard },
  { title: "Library", href: "/library", icon: Film },
  { title: "Batch compose", href: "/compose", icon: Send },
  { title: "Queue", href: "/queue", icon: Clock },
  { title: "Calendar", href: "/calendar", icon: CalendarDays },
  { title: "Analytics", href: "/analytics", icon: BarChart3 },
  { title: "History", href: "/history", icon: History },
];

const NAV_SYSTEM = [
  { title: "Accounts", href: "/accounts", icon: Users },
  { title: "Settings", href: "/settings", icon: Settings },
];

export type SidebarCounts = {
  library?: number;
  queue?: number;
  history?: number;
  accounts?: number;
  accountsWarning?: boolean;
};

export function AppSidebar({ counts }: { counts?: SidebarCounts }) {
  const pathname = usePathname();
  const router = useRouter();
  const { state, isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const isCollapsed = state === "collapsed" && !isMobile;
  const [signingOut, setSigningOut] = useState(false);

  const countByHref: Record<string, number | undefined> = {
    "/library": counts?.library,
    "/queue": counts?.queue,
    "/history": counts?.history,
    "/accounts": counts?.accounts,
  };

  async function handleLogout() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        toast.error("Failed to sign out.");
        return;
      }
      if (isMobile) setOpenMobile(false);
      router.push("/login");
      router.refresh();
    } catch {
      toast.error("Could not reach the local server.");
    } finally {
      setSigningOut(false);
    }
  }

  function renderItems(items: typeof NAV_PRIMARY) {
    return items.map((item) => {
      const isActive =
        item.href === "/"
          ? pathname === "/"
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
      const badgeCount = countByHref[item.href];
      const showAccountsWarn = item.href === "/accounts" && counts?.accountsWarning;
      const showLibraryEmpty = item.href === "/library" && counts?.library === 0;
      const badgeLabel =
        typeof badgeCount === "number" && badgeCount > 99 ? "99+" : badgeCount;
      const tooltipText = [
        item.title,
        typeof badgeCount === "number" && badgeCount > 0
          ? item.href === "/library"
            ? `(${badgeCount} videos)`
            : item.href === "/queue"
              ? `(${badgeCount} in queue)`
              : `(${badgeCount})`
          : null,
        showAccountsWarn ? "reconnect needed" : null,
        showLibraryEmpty ? "nothing imported yet" : null,
      ]
        .filter(Boolean)
        .join(" ");
      return (
        <SidebarMenuItem key={item.href} className="relative">
          <SidebarMenuButton
            isActive={isActive}
            tooltip={tooltipText}
            render={
              <Link
                href={item.href}
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                }}
              />
            }
            className="h-9 font-bold group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!"
          >
            <item.icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
              {item.title}
            </span>
            {showAccountsWarn && (
              <span
                title="One or more accounts need reconnect"
                className="pill-error ml-auto rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0.5 group-data-[collapsible=icon]:right-0.5 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:px-1"
              >
                !
              </span>
            )}
            {typeof badgeCount === "number" && badgeCount > 0 && !showAccountsWarn && (
              <span
                className={
                  (isActive
                    ? "tabular-num ml-auto text-xs font-bold text-main-foreground"
                    : "tabular-num ml-auto text-xs font-medium text-muted-foreground") +
                  " group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0.5 group-data-[collapsible=icon]:right-0.5 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:h-4 group-data-[collapsible=icon]:min-w-4 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full group-data-[collapsible=icon]:border group-data-[collapsible=icon]:border-border group-data-[collapsible=icon]:bg-main group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:text-[10px] group-data-[collapsible=icon]:leading-none group-data-[collapsible=icon]:text-main-foreground"
                }
              >
                {badgeLabel}
              </span>
            )}
            {showLibraryEmpty && (
              <span
                title="Library is empty — import a kit to get started"
                className="ml-auto rounded-base bg-amber-100 px-1.5 py-0.5 text-[10px] leading-none font-bold text-amber-900 group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0.5 group-data-[collapsible=icon]:right-0.5 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:size-2 group-data-[collapsible=icon]:rounded-full group-data-[collapsible=icon]:border group-data-[collapsible=icon]:border-border group-data-[collapsible=icon]:bg-amber-400 group-data-[collapsible=icon]:p-0"
              >
                <span className="group-data-[collapsible=icon]:hidden">Empty</span>
              </span>
            )}
          </SidebarMenuButton>
        </SidebarMenuItem>
      );
    });
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-16 flex-row items-center justify-between gap-2 border-b-2 border-border px-3 py-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2">
        {isCollapsed ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={toggleSidebar}
                  aria-label="Expand sidebar"
                  className="group/brand relative flex size-9 shrink-0 cursor-e-resize items-center justify-center rounded-base border-2 border-border bg-main text-main-foreground font-heading text-sm font-bold shadow-[2px_2px_0px_0px_var(--border)] transition-colors hover:bg-secondary-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              <span className="transition-opacity duration-150 group-hover/brand:opacity-0 group-focus-visible/brand:opacity-0">
                HP
              </span>
              <PanelLeftOpen
                className="absolute size-4 opacity-0 transition-opacity duration-150 group-hover/brand:opacity-100 group-focus-visible/brand:opacity-100"
                aria-hidden="true"
              />
            </TooltipTrigger>
            <TooltipContent side="right" align="center">
              Expand sidebar (Ctrl+B)
            </TooltipContent>
          </Tooltip>
        ) : (
          <>
            <Link
              href="/"
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
              className="flex min-w-0 items-center gap-2.5"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-base border-2 border-border bg-main text-main-foreground font-heading text-sm font-bold shadow-[2px_2px_0px_0px_var(--border)]">
                HP
              </div>
              <div className="flex min-w-0 flex-col leading-tight">
                <span className="truncate font-heading text-sm font-bold tracking-tight text-foreground">
                  Hubz Publisher
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  Local social studio
                </span>
              </div>
            </Link>

            <Button
              type="button"
              variant="noShadow"
              size="icon"
              onClick={toggleSidebar}
              aria-label="Collapse sidebar"
              title="Collapse sidebar (Ctrl+B)"
              className="hidden size-8 shrink-0 cursor-pointer bg-secondary-background text-foreground hover:bg-main hover:text-main-foreground md:inline-flex"
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </Button>
          </>
        )}
      </SidebarHeader>

      <SidebarContent className="py-2 group-data-[collapsible=icon]:py-2">
        <SidebarGroup className="px-2.5 py-2 group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:py-2.5">
          <SidebarGroupLabel className="text-xs font-heading font-bold text-foreground group-data-[collapsible=icon]:hidden">
            Publishing
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1.5 group-data-[collapsible=icon]:items-center">
              {renderItems(NAV_PRIMARY)}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="border-t-2 border-border px-2.5 py-2.5 group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:py-2.5">
          <SidebarGroupLabel className="text-xs font-heading font-bold text-foreground group-data-[collapsible=icon]:hidden">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1.5 group-data-[collapsible=icon]:items-center">
              {renderItems(NAV_SYSTEM)}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t-2 border-border p-2.5 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:p-2.5">
        <Button
          type="button"
          variant="neutral"
          size="sm"
          disabled={signingOut}
          onClick={handleLogout}
          aria-label="Sign out"
          title="Sign out"
          className="w-full justify-start cursor-pointer group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          <LogOut className="size-4 shrink-0" aria-hidden="true" />
          <span className="group-data-[collapsible=icon]:hidden whitespace-nowrap">
            {signingOut ? "Signing out…" : "Sign out"}
          </span>
        </Button>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
