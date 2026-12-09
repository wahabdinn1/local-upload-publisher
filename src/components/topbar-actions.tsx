"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { FolderSync, Plus, RefreshCw } from "lucide-react";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import type { ActionableNotificationsPayload } from "@/server/notifications";

export function TopbarActions({
  initialNotifications,
}: {
  initialNotifications: ActionableNotificationsPayload;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const isComposePage = pathname === "/compose";
  const pageHasPrimaryComposeCta = pathname === "/" || pathname === "/queue";

  async function handleSyncProjects() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/hubz-import", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync-all" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        imported?: number;
        importErrors?: number;
        updated?: number;
        checked?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to sync projects.");
        return;
      }

      const imported = data.imported ?? 0;
      const updated = data.updated ?? 0;
      const importErrors = data.importErrors ?? 0;
      const parts: string[] = [];
      if (imported > 0) parts.push(`${imported} imported`);
      if (updated > 0) parts.push(`${updated} updated`);
      if (importErrors > 0) parts.push(`${importErrors} failed`);

      if (parts.length > 0) {
        toast.success(`Projects synced: ${parts.join(", ")}.`);
      } else {
        toast.info(`All ${data.checked ?? 0} projects are already up to date.`);
      }
      router.refresh();
    } catch {
      toast.error("Network error while syncing projects.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
      <ThemeToggle />
      <NotificationBell initialData={initialNotifications} />
      <Button
        type="button"
        variant="neutral"
        size="icon-sm"
        disabled={syncing}
        onClick={handleSyncProjects}
        aria-label={syncing ? "Syncing projects" : "Sync projects"}
        title={syncing ? "Syncing projects..." : "Import new projects & refresh changed kits"}
        className="cursor-pointer lg:hidden"
      >
        {syncing ? (
          <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <FolderSync className="size-4" aria-hidden="true" />
        )}
      </Button>
      <Button
        type="button"
        variant="neutral"
        size="sm"
        disabled={syncing}
        onClick={handleSyncProjects}
        title="Import new projects & refresh changed kits"
        className="hidden cursor-pointer lg:inline-flex"
      >
        {syncing ? (
          <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <FolderSync className="size-4" aria-hidden="true" />
        )}
        <span>{syncing ? "Syncing…" : "Sync projects"}</span>
      </Button>
      {!isComposePage && (
        <Button
          variant={pageHasPrimaryComposeCta ? "neutral" : "default"}
          size="sm"
          nativeButton={false}
          render={<Link href="/compose" />}
        >
          <Plus className="size-4" aria-hidden="true" />
          <span className="lg:hidden">Compose</span>
          <span className="hidden lg:inline">Batch compose</span>
        </Button>
      )}
    </div>
  );
}
