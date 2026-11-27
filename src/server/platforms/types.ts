export const PLATFORMS = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type ValidationIssue = {
  level: "error" | "warning";
  code: string;
  message: string;
  suggestedAction?: "FALLBACK_PAGE_VIDEO" | "TRIM_TO_90S" | "MANUAL_ACTION";
};

export type UploadProgressSnapshot = {
  jobId: string;
  stage: "INITIALIZING" | "UPLOADING_VIDEO" | "UPLOADING_THUMBNAIL" | "UPLOADING_CAPTIONS" | "FINALIZING";
  bytesUploaded: number;
  totalBytes: number;
  bytesPerSec: number;
  percent: number;
  updatedAt: string;
};

export type PublishInput = {
  jobId: string;
  filePath: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  thumbnail9x16Path?: string | null;
  thumbnail16x9Path?: string | null;
  subtitlePath?: string | null;
  title?: string | null;
  caption: string;
  attributionText?: string | null;
  scheduledAt: Date;
  timezone: string;
  privacy?: "PUBLIC" | "UNLISTED" | "PRIVATE";
  accountId?: string | null;
  platformOptions: Record<string, unknown>;
  onProgress?: (snapshot: UploadProgressSnapshot) => void | Promise<void>;
};

export type PublishResult = {
  status: "PUBLISHED" | "PLATFORM_SCHEDULED" | "ACTION_REQUIRED";
  remoteId?: string;
  remoteUrl?: string;
  remoteContainerId?: string;
  message?: string;
};

export interface PlatformAdapter {
  readonly platform: Platform;
  validate(input: PublishInput): ValidationIssue[];
  publishOrSchedule(input: PublishInput): Promise<PublishResult>;
  reconcile?(jobId: string): Promise<PublishResult | null>;
}
