import { cn } from "@/lib/utils";
import { isLongFormDuration } from "@/server/publishing/validation";

function PlatformGlyph({ platform }: { platform: string }) {
  switch (platform) {
    case "YOUTUBE":
      return (
        <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 fill-current" aria-hidden="true">
          <path d="M14.7 4.4a1.8 1.8 0 0 0-1.3-1.3C12.2 2.8 8 2.8 8 2.8s-4.2 0-5.4.3a1.8 1.8 0 0 0-1.3 1.3C1 5.6 1 8 1 8s0 2.4.3 3.6a1.8 1.8 0 0 0 1.3 1.3c1.2.3 5.4.3 5.4.3s4.2 0 5.4-.3a1.8 1.8 0 0 0 1.3-1.3C15 10.4 15 8 15 8s0-2.4-.3-3.6ZM6.6 10.2V5.8L10.4 8l-3.8 2.2Z" />
        </svg>
      );
    case "FACEBOOK":
      return (
        <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 fill-current" aria-hidden="true">
          <path d="M15 8a7 7 0 1 0-8.1 6.9v-4.9H5.1V8h1.8V6.4c0-1.8 1.1-2.8 2.7-2.8.8 0 1.6.1 1.6.1v1.8h-.9c-.9 0-1.2.6-1.2 1.1V8h2l-.3 2H9.1v4.9A7 7 0 0 0 15 8Z" />
        </svg>
      );
    case "INSTAGRAM":
      return (
        <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 fill-none stroke-current" strokeWidth="1.6" aria-hidden="true">
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="3" />
          <circle cx="8" cy="8" r="2.7" />
          <circle cx="11.4" cy="4.6" r="0.6" className="fill-current stroke-none" />
        </svg>
      );
    case "TIKTOK":
      return (
        <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 fill-current" aria-hidden="true">
          <path d="M10.7 2h-1.8v8.1a1.7 1.7 0 1 1-1.2-1.6V6.6a3.5 3.5 0 1 0 3 3.5V5.9a4.7 4.7 0 0 0 2.8.9V5a2.9 2.9 0 0 1-2.8-3Z" />
        </svg>
      );
    default:
      return null;
  }
}

const PLATFORM_META: Record<string, { label: string; brandClass: string }> = {
  YOUTUBE: { label: "YouTube", brandClass: "brand-yt" },
  FACEBOOK: { label: "Facebook", brandClass: "brand-fb" },
  INSTAGRAM: { label: "Instagram Reels", brandClass: "brand-ig" },
  TIKTOK: { label: "TikTok", brandClass: "brand-tt" },
};

export function PlatformBadge({
  platform,
  durationMs,
  className,
}: {
  platform: string;
  durationMs?: number | null;
  className?: string;
}) {
  const base = PLATFORM_META[platform] ?? {
    label: platform,
    brandClass: "pill-neutral",
  };
  const label =
    platform === "YOUTUBE" && durationMs != null
      ? isLongFormDuration(durationMs)
        ? "YouTube Video"
        : "YouTube Shorts"
      : base.label;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap",
        base.brandClass,
        className
      )}
    >
      <PlatformGlyph platform={platform} />
      <span>{label}</span>
    </span>
  );
}
