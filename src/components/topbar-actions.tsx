"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderSync, Plus } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export function TopbarActions() {
  const pathname = usePathname();
  const isComposePage = pathname === "/compose";
  const pageHasPrimaryComposeCta = pathname === "/" || pathname === "/queue";

  return (
    <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
      <ThemeToggle />
      <Button
        variant="neutral"
        size="icon-sm"
        nativeButton={false}
        render={<Link href="/library" />}
        aria-label="Sync projects in library"
        title="Sync projects"
        className="lg:hidden"
      >
        <FolderSync className="size-4" aria-hidden="true" />
      </Button>
      <Button
        variant="neutral"
        size="sm"
        nativeButton={false}
        render={<Link href="/library" />}
        className="hidden lg:inline-flex"
      >
        <FolderSync className="size-4" aria-hidden="true" />
        <span>Sync projects</span>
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
