import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { DEFAULT_API_TIMEOUT_MS, fetchWithTimeout } from "@/lib/http";
import { PlatformApiError } from "../publishing/retry";

export type MetaGraphErrorPayload = {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    is_transient?: boolean;
    error_user_msg?: string;
    fbtrace_id?: string;
  };
  debug_info?: {
    type?: string;
    message?: string;
    retriable?: boolean;
  };
  rawBodySnippet?: string;
};

const TRANSIENT_META_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);
const RUPLOAD_WRITE_CHUNK_BYTES = 128 * 1024; // 128 KiB chunks for smooth TCP backpressure & live MB/s
const RUPLOAD_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export function classifyMetaGraphError(
  httpStatus: number,
  body: MetaGraphErrorPayload
): {
  retryable: boolean;
  isAuthExpired: boolean;
  code: string;
  message: string;
} {
  const err = body.error;
  const dbg = body.debug_info;
  const codeNum = err?.code;
  const isAuthExpired = codeNum === 190;

  if (dbg && (dbg.type || dbg.message)) {
    const isTransientRuploadTimeout = dbg.type === "ProcessingFailedError";
    const retryable =
      Boolean(dbg.retriable) ||
      isTransientRuploadTimeout ||
      httpStatus === 408 ||
      httpStatus === 429 ||
      (httpStatus >= 500 && httpStatus < 600);
    const label = [dbg.type, dbg.message].filter(Boolean).join(": ");
    return {
      retryable,
      isAuthExpired: false,
      code: dbg.type ? `META_RUPLOAD_${dbg.type.toUpperCase()}` : `META_HTTP_${httpStatus}`,
      message: label || `Meta rupload failed (HTTP ${httpStatus})`,
    };
  }

  const retryable =
    !isAuthExpired &&
    (Boolean(err?.is_transient) ||
      httpStatus === 408 ||
      httpStatus === 429 ||
      (httpStatus >= 500 && httpStatus < 600) ||
      (codeNum != null && TRANSIENT_META_CODES.has(codeNum)));

  const message =
    err?.error_user_msg ||
    err?.message ||
    (body.rawBodySnippet
      ? `Meta Graph API request failed (HTTP ${httpStatus}): ${body.rawBodySnippet}`
      : `Meta Graph API request failed (HTTP ${httpStatus})`);

  const code = codeNum != null ? `META_${codeNum}` : `META_HTTP_${httpStatus}`;

  return { retryable, isAuthExpired, code, message };
}

export function throwMetaGraphError(
  httpStatus: number,
  body: MetaGraphErrorPayload,
  context: string
): never {
  const classified = classifyMetaGraphError(httpStatus, body);
  throw new PlatformApiError({
    message: `${context}: ${classified.message}`,
    code: classified.code,
    httpStatus,
    retryable: classified.retryable,
  });
}

export function combineCaptionWithAttribution(
  caption: string,
  attributionText: string | null | undefined,
  maxChars: number
): string {
  let text = caption.trim();
  const attr = attributionText?.trim();
  if (attr && !text.toLowerCase().includes(attr.toLowerCase())) {
    text = `${text}\n\n${attr}`;
  }
  return text.slice(0, maxChars);
}

export type MetaRuploadProbe = {
  bytesTransferred: number;
  uploadComplete: boolean;
  statusCode: string | null;
  expired: boolean;
};

export async function probeMetaRuploadProgress(opts: {
  nodeId: string;
  accessToken: string;
  graphVersion: string;
  fetchImpl?: typeof fetch;
}): Promise<MetaRuploadProbe> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = new URL(`https://graph.facebook.com/${opts.graphVersion}/${opts.nodeId}`);
  url.searchParams.set("fields", "status,status_code");
  url.searchParams.set("access_token", opts.accessToken);

  const res = await fetchWithTimeout(url.toString(), undefined, DEFAULT_API_TIMEOUT_MS, fetchImpl);
  if (!res.ok) {
    return {
      bytesTransferred: 0,
      uploadComplete: false,
      statusCode: null,
      expired: res.status === 400 || res.status === 404 || res.status === 410,
    };
  }

  const data = (await res.json().catch(() => ({}))) as {
    status_code?: string;
    status?: {
      video_status?: string;
      uploading_phase?: {
        status?: string;
        bytes_transfered?: number;
        bytes_transferred?: number;
      };
    };
  };

  const uploadingPhase = data.status?.uploading_phase;
  const rawBytes =
    uploadingPhase?.bytes_transfered ?? uploadingPhase?.bytes_transferred ?? 0;
  const bytesTransferred =
    typeof rawBytes === "number" && Number.isFinite(rawBytes) && rawBytes >= 0
      ? rawBytes
      : 0;

  const uploadComplete =
    uploadingPhase?.status === "complete" ||
    data.status_code === "FINISHED" ||
    data.status_code === "PUBLISHED";

  const expired =
    data.status_code === "EXPIRED" || data.status?.video_status === "expired";

  return {
    bytesTransferred,
    uploadComplete,
    statusCode: data.status_code ?? null,
    expired,
  };
}

function readChunkFromFd(
  fd: number,
  position: number,
  length: number
): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length);
  return new Promise((resolve, reject) => {
    fs.read(fd, buffer, 0, length, position, (err, bytesRead) => {
      if (err) reject(err);
      else resolve(bytesRead === length ? buffer : buffer.subarray(0, bytesRead));
    });
  });
}

async function uploadFileViaNodeHttp(opts: {
  uploadUrl: string;
  filePath: string;
  totalBytes: number;
  startOffset: number;
  remainingBytes: number;
  accessToken: string;
  onProgress?: (bytesUploaded: number, bytesPerSec: number) => void | Promise<void>;
}): Promise<Record<string, unknown>> {
  const targetUrl = new URL(opts.uploadUrl);
  const transport = targetUrl.protocol === "http:" ? http : https;
  const fd = fs.openSync(/*turbopackIgnore: true*/ opts.filePath, "r");

  try {
    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      let settled = false;
      let abortedError: Error | null = null;

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        abortedError = err instanceof Error ? err : new Error(String(err));
        reject(abortedError);
      };

      const startedAtMs = Date.now();
      const req = transport.request(
        targetUrl,
        {
          method: "POST",
          headers: {
            Authorization: `OAuth ${opts.accessToken}`,
            offset: String(opts.startOffset),
            file_size: String(opts.totalBytes),
            "Content-Type": "application/octet-stream",
            "Content-Length": String(opts.remainingBytes),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            if (settled) return;
            const status = res.statusCode ?? 500;
            const rawText = Buffer.concat(chunks).toString("utf8");
            let data: MetaGraphErrorPayload & Record<string, unknown> = {};
            try {
              data = rawText
                ? (JSON.parse(rawText) as MetaGraphErrorPayload & Record<string, unknown>)
                : {};
            } catch {
              data = rawText ? { rawBodySnippet: rawText.slice(0, 240) } : {};
            }

            if (status < 200 || status >= 300 || data.error || data.debug_info) {
              if (!data.error && !data.debug_info && rawText) {
                data.rawBodySnippet = rawText.slice(0, 240);
              }
              try {
                throwMetaGraphError(status, data, "Meta rupload binary transfer failed");
              } catch (err) {
                fail(err);
              }
              return;
            }

            settled = true;
            const totalElapsedSec = Math.max(0.1, (Date.now() - startedAtMs) / 1000);
            const endToEndSpeed = opts.remainingBytes / totalElapsedSec;
            Promise.resolve(opts.onProgress?.(opts.totalBytes, endToEndSpeed))
              .catch(() => null)
              .finally(() => resolve(data));
          });
          res.on("error", fail);
        }
      );

      req.setTimeout(RUPLOAD_IDLE_TIMEOUT_MS, () => {
        req.destroy(new Error("Meta rupload socket timed out after 5 minutes of inactivity"));
      });
      req.on("error", fail);

      const waitForDrain = () =>
        new Promise<void>((resDrain, rejDrain) => {
          if (abortedError) {
            rejDrain(abortedError);
            return;
          }
          const onDrain = () => {
            cleanup();
            resDrain();
          };
          const onError = (err: Error) => {
            cleanup();
            rejDrain(err);
          };
          const onClose = () => {
            cleanup();
            if (abortedError) rejDrain(abortedError);
            else resDrain();
          };
          const cleanup = () => {
            req.off("drain", onDrain);
            req.off("error", onError);
            req.off("close", onClose);
          };
          req.once("drain", onDrain);
          req.once("error", onError);
          req.once("close", onClose);
        });

      void (async () => {
        try {
          let cursor = opts.startOffset;
          let bytesSent = 0;
          let lastProgressAt = 0;
          let windowStartAt = startedAtMs;
          let windowBytes = 0;

          while (cursor < opts.totalBytes && !abortedError) {
            const len = Math.min(RUPLOAD_WRITE_CHUNK_BYTES, opts.totalBytes - cursor);
            const slice = await readChunkFromFd(fd, cursor, len);
            if (slice.byteLength === 0) break;

            const canContinue = req.write(slice);
            if (!canContinue) {
              // Pause disk reads until kernel TCP send buffer actually drains over the network
              await waitForDrain();
            }

            cursor += slice.byteLength;
            bytesSent += slice.byteLength;
            windowBytes += slice.byteLength;

            const now = Date.now();
            if (now - lastProgressAt >= 1000 || cursor >= opts.totalBytes) {
              const windowElapsedSec = Math.max(0.25, (now - windowStartAt) / 1000);
              const speed = windowBytes / windowElapsedSec;
              lastProgressAt = now;
              if (now - windowStartAt >= 4000) {
                windowStartAt = now;
                windowBytes = 0;
              }
              await opts.onProgress?.(opts.startOffset + bytesSent, speed);
            }
          }

          if (!abortedError) {
            req.end();
          }
        } catch (err) {
          req.destroy();
          fail(err);
        }
      })();
    });
  } finally {
    fs.closeSync(fd);
  }
}

export async function uploadFileToMetaRupload(opts: {
  uploadUrl: string;
  filePath: string;
  totalBytes: number;
  startOffset?: number;
  accessToken: string;
  onProgress?: (bytesUploaded: number, bytesPerSec: number) => void | Promise<void>;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const startOffset = Math.max(0, Math.min(opts.totalBytes, opts.startOffset ?? 0));
  const remainingBytes = opts.totalBytes - startOffset;

  if (remainingBytes <= 0) {
    await opts.onProgress?.(opts.totalBytes, 0);
    return { success: true };
  }

  // Default live path uses node:https/http with strict TCP drain backpressure and no undici 5-min headersTimeout
  if (!opts.fetchImpl) {
    return uploadFileViaNodeHttp({
      uploadUrl: opts.uploadUrl,
      filePath: opts.filePath,
      totalBytes: opts.totalBytes,
      startOffset,
      remainingBytes,
      accessToken: opts.accessToken,
      onProgress: opts.onProgress,
    });
  }

  // Injectable fetch path (used by unit tests) using pull-based backpressure
  const fd = fs.openSync(/*turbopackIgnore: true*/ opts.filePath, "r");
  const startedAtMs = Date.now();
  let cursor = startOffset;
  let bytesSent = 0;

  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (cursor >= opts.totalBytes) {
          controller.close();
          return;
        }
        const len = Math.min(RUPLOAD_WRITE_CHUNK_BYTES, opts.totalBytes - cursor);
        const slice = await readChunkFromFd(fd, cursor, len);
        if (slice.byteLength === 0) {
          controller.close();
          return;
        }
        cursor += slice.byteLength;
        bytesSent += slice.byteLength;
        const elapsedSec = Math.max(0.1, (Date.now() - startedAtMs) / 1000);
        await opts.onProgress?.(startOffset + bytesSent, bytesSent / elapsedSec);
        controller.enqueue(new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength));
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      // closed in finally below
    },
  });

  try {
    const init: RequestInit & { duplex?: "half" } = {
      method: "POST",
      headers: {
        Authorization: `OAuth ${opts.accessToken}`,
        offset: String(startOffset),
        file_size: String(opts.totalBytes),
        "Content-Type": "application/octet-stream",
        "Content-Length": String(remainingBytes),
      },
      body: webStream,
      duplex: "half",
    };

    const res = await opts.fetchImpl(opts.uploadUrl, init);
    const data = (await res.json().catch(() => ({}))) as MetaGraphErrorPayload &
      Record<string, unknown>;

    if (!res.ok || data.error) {
      throwMetaGraphError(res.status, data, "Meta rupload binary transfer failed");
    }

    const totalElapsedSec = Math.max(0.1, (Date.now() - startedAtMs) / 1000);
    await opts.onProgress?.(opts.totalBytes, remainingBytes / totalElapsedSec);
    return data;
  } finally {
    fs.closeSync(fd);
  }
}
