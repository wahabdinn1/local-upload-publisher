"use client";

export type ThumbnailVariantOption = {
  id?: string;
  label: string;
  file: string;
  hook?: string;
  titleIndex?: number;
  path: string;
};

export function ThumbnailVariantPicker({
  variants,
  selectedPath,
  active = true,
  onSelect,
}: {
  variants: ThumbnailVariantOption[];
  selectedPath: string;
  active?: boolean;
  onSelect: (path: string) => void;
}) {
  if (variants.length <= 1) return null;

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {variants.map((tv) => {
        const isSelected = active && selectedPath === tv.path;
        return (
          <button
            key={tv.path}
            type="button"
            onClick={() => onSelect(tv.path)}
            aria-pressed={isSelected}
            className={`min-w-0 cursor-pointer overflow-hidden rounded-base border-2 text-left transition ${
              isSelected
                ? "border-foreground ring-2 ring-main"
                : "border-border opacity-85 hover:opacity-100"
            }`}
          >
            <div className="aspect-video w-full bg-background">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/media/stream/${tv.path}`}
                alt={tv.label}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="space-y-0.5 bg-background px-2 py-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-1 font-bold text-foreground">
                <span className="truncate">{tv.label}</span>
                {isSelected && (
                  <span className="shrink-0 rounded-base border border-border bg-main px-1.5 py-0.5 text-[10px] leading-none font-bold text-main-foreground">
                    Selected
                  </span>
                )}
              </div>
              {tv.hook && (
                <div className="truncate text-[10px] font-medium text-muted-foreground">
                  {tv.hook}
                </div>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
