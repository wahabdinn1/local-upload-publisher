import { cn } from "@/lib/utils";

const STATUS_META: Record<string, { label: string; pillClass: string }> = {
  DRAFT: { label: "Draft", pillClass: "pill-neutral" },
  SCHEDULED: { label: "Scheduled (Local)", pillClass: "pill-info" },
  READY: { label: "Ready", pillClass: "pill-info" },
  PROCESSING: { label: "Processing", pillClass: "pill-warning" },
  PLATFORM_SCHEDULED: { label: "Scheduled on Platform", pillClass: "pill-success" },
  PUBLISHED: { label: "Published", pillClass: "pill-success" },
  ACTION_REQUIRED: { label: "Action Required", pillClass: "pill-warning" },
  RETRY_WAIT: { label: "Retry Wait", pillClass: "pill-warning" },
  UNKNOWN_RESULT: { label: "Needs Reconcile", pillClass: "pill-warning" },
  FAILED: { label: "Failed", pillClass: "pill-error" },
  CANCELLED: { label: "Cancelled", pillClass: "pill-neutral line-through" },
};

export function PublishStatusBadge({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const meta = STATUS_META[status] ?? {
    label: status,
    pillClass: "pill-neutral",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-base px-2.5 py-0.5 text-xs font-bold whitespace-nowrap",
        meta.pillClass,
        className
      )}
    >
      {meta.label}
    </span>
  );
}
