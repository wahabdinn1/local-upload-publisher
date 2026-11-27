export const MAX_PUBLISH_ATTEMPTS = 5;

const BACKOFF_SECONDS = [30, 120, 600, 1800];

export class PlatformApiError extends Error {
  readonly code: string;
  readonly httpStatus?: number;
  readonly retryable: boolean;
  readonly retryAfterSec?: number;

  constructor(opts: {
    message: string;
    code: string;
    httpStatus?: number;
    retryable: boolean;
    retryAfterSec?: number;
  }) {
    super(opts.message);
    this.name = "PlatformApiError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.retryable = opts.retryable;
    this.retryAfterSec = opts.retryAfterSec;
  }
}

export function classifyHttpErrorRetryable(
  httpStatus: number,
  reasonCode?: string
): boolean {
  const nonRetryableReasons = new Set([
    "quotaExceeded",
    "uploadLimitExceeded",
    "forbidden",
    "insufficientPermissions",
    "invalid_grant",
    "unauthorized",
    "invalidTitle",
    "invalidDescription",
    "invalidTags",
  ]);
  if (reasonCode && nonRetryableReasons.has(reasonCode)) {
    return false;
  }
  if (httpStatus === 408 || httpStatus === 429) return true;
  if (httpStatus >= 500 && httpStatus < 600) return true;
  return false;
}

function extractErrorDetail(err: Error): string {
  const parts: string[] = [err.message || "Unknown worker error"];
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const causeCode = (cause as Error & { code?: unknown }).code;
    const detail = [
      cause.message,
      typeof causeCode === "string" && !cause.message.includes(causeCode) ? causeCode : "",
    ]
      .filter(Boolean)
      .join(" / ");
    if (detail) parts.push(`(${detail})`);
  } else if (typeof cause === "string" && cause.trim()) {
    parts.push(`(${cause.trim()})`);
  }
  return parts.join(" ");
}

export function isRetryablePlatformError(err: unknown): {
  retryable: boolean;
  code: string;
  message: string;
  retryAfterSec?: number;
} {
  if (err instanceof PlatformApiError) {
    return {
      retryable: err.retryable,
      code: err.code,
      message: err.message,
      retryAfterSec: err.retryAfterSec,
    };
  }
  if (err instanceof Error) {
    const msg = extractErrorDetail(err);
    const looksTransient =
      /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_|fetch failed|network|socket|timeout|AbortError/i.test(
        msg
      );
    return {
      retryable: looksTransient,
      code: looksTransient ? "NETWORK_TRANSIENT" : "ADAPTER_ERROR",
      message: msg,
    };
  }
  return {
    retryable: false,
    code: "ADAPTER_ERROR",
    message: "Unknown worker error",
  };
}

export function computeNextRetryAt(
  attemptCount: number,
  retryAfterSec?: number,
  nowMs = Date.now(),
  jitterRatio = Math.random()
): Date {
  const idx = Math.max(0, Math.min(BACKOFF_SECONDS.length - 1, attemptCount - 1));
  const baseSec = retryAfterSec && retryAfterSec > 0 ? retryAfterSec : BACKOFF_SECONDS[idx];
  const jitter = Math.round(baseSec * 0.15 * jitterRatio);
  return new Date(nowMs + (baseSec + jitter) * 1000);
}
