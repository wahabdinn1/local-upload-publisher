"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 motion-safe:animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--secondary-background)",
          "--normal-text": "var(--foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-base)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast:
            "cn-toast bg-secondary-background! text-foreground! border-2! border-border! rounded-base! shadow-shadow! font-sans! text-sm! font-bold! px-4! py-3! opacity-100!",
          title: "font-heading! font-bold! text-sm!",
          description: "text-xs! font-medium! opacity-90!",
          success:
            "bg-[var(--status-success-bg)]! text-[var(--status-success-fg)]! border-border!",
          error:
            "bg-[var(--status-error-bg)]! text-[var(--status-error-fg)]! border-border!",
          warning:
            "bg-[var(--status-warning-bg)]! text-[var(--status-warning-fg)]! border-border!",
          info:
            "bg-[var(--status-info-bg)]! text-[var(--status-info-fg)]! border-border!",
          actionButton:
            "bg-main! text-main-foreground! border-2! border-border! rounded-base! font-bold!",
          cancelButton:
            "bg-secondary-background! text-foreground! border-2! border-border! rounded-base! font-bold!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
