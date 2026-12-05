"use client";

export function MetadataDiffBlocks({
  beforeLabel,
  afterLabel,
  title,
  caption,
  tags,
}: {
  beforeLabel: string;
  afterLabel: string;
  title?: { before: string | null | undefined; after: string | null | undefined } | null;
  caption?: { before: string | null | undefined; after: string | null | undefined } | null;
  tags?: { before: string[] | undefined; after: string[] | undefined } | null;
}) {
  return (
    <>
      {title && (
        <div className="min-w-0 space-y-1.5">
          <div className="text-xs font-bold text-foreground">Title</div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <div className="min-w-0 rounded-base border border-border border-l-4 border-l-muted-foreground/50 bg-secondary-background/60 p-2.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              <span className="block text-[11px] font-bold text-muted-foreground mb-1">
                {beforeLabel}
              </span>
              {title.before || "(empty)"}
            </div>
            <div className="min-w-0 rounded-base border-2 border-border border-l-4 border-l-main bg-secondary-background p-2.5 text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]">
              <span className="block text-[11px] font-bold text-foreground mb-1">
                {afterLabel}
              </span>
              {title.after || "(empty)"}
            </div>
          </div>
        </div>
      )}

      {caption && (
        <div className="min-w-0 space-y-1.5">
          <div className="text-xs font-bold text-foreground">Description</div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <div className="min-w-0 max-h-40 overflow-y-auto rounded-base border border-border border-l-4 border-l-muted-foreground/50 bg-secondary-background/60 p-2.5 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
              <span className="block text-[11px] font-bold text-muted-foreground mb-1">
                {beforeLabel}
              </span>
              {caption.before || "(empty)"}
            </div>
            <div className="min-w-0 max-h-40 overflow-y-auto rounded-base border-2 border-border border-l-4 border-l-main bg-secondary-background p-2.5 text-xs leading-relaxed text-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
              <span className="block text-[11px] font-bold text-foreground mb-1">
                {afterLabel}
              </span>
              {caption.after || "(empty)"}
            </div>
          </div>
        </div>
      )}

      {tags && (
        <div className="min-w-0 space-y-1.5">
          <div className="text-xs font-bold text-foreground">Tags</div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <div className="min-w-0 rounded-base border border-border border-l-4 border-l-muted-foreground/50 bg-secondary-background/60 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              <span className="block font-sans text-[11px] font-bold text-muted-foreground mb-1">
                {beforeLabel} ({tags.before?.length ?? 0})
              </span>
              {tags.before?.join(", ") || "(none)"}
            </div>
            <div className="min-w-0 rounded-base border-2 border-border border-l-4 border-l-main bg-secondary-background p-2.5 font-mono text-[11px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
              <span className="block font-sans text-[11px] font-bold text-foreground mb-1">
                {afterLabel} ({tags.after?.length ?? 0})
              </span>
              {tags.after?.join(", ") || "(none)"}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
