"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

export function ThemeToggle({ showLabel = false }: { showLabel?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();

  function handleToggle() {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  }

  return (
    <Button
      type="button"
      variant="neutral"
      size={showLabel ? "sm" : "icon-sm"}
      onClick={handleToggle}
      aria-label="Toggle dark and light theme"
      className="cursor-pointer"
    >
      <Sun className="size-4 hidden dark:block" aria-hidden="true" />
      <Moon className="size-4 block dark:hidden" aria-hidden="true" />
      {showLabel && (
        <>
          <span className="hidden dark:inline">Light mode</span>
          <span className="inline dark:hidden">Dark mode</span>
        </>
      )}
    </Button>
  );
}
