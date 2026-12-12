import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { verifySignedMediaAsset } from "../lib/crypto";
import { detectMimeType, resolveSafeMediaPath } from "../lib/media/ffprobe";
import { prisma } from "../lib/prisma";
import { resolveVideoMediaFilePath } from "../features/hubz-importer/scanner";

const execFileAsync = promisify(execFile);

async function ensureJpegCover(sourcePath: string, assetId: string): Promise<string> {
  const ext = path.extname(sourcePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") {
    return sourcePath;
  }
  const jpgPath = resolveSafeMediaPath(`derivatives/ig-cover-${assetId}.jpg`);
  try {
    const srcStat = fs.statSync(/*turbopackIgnore: true*/ sourcePath);
    if (fs.existsSync(/*turbopackIgnore: true*/ jpgPath)) {
      const dstStat = fs.statSync(/*turbopackIgnore: true*/ jpgPath);
      if (dstStat.size > 0 && dstStat.mtimeMs >= srcStat.mtimeMs) {
        return jpgPath;
      }
    }
    fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(jpgPath), { recursive: true });
    await execFileAsync(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-i", sourcePath, "-frames:v", "1", "-q:v", "3", jpgPath],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    if (fs.existsSync(/*turbopackIgnore: true*/ jpgPath) && fs.statSync(/*turbopackIgnore: true*/ jpgPath).size > 0) {
      return jpgPath;
    }
  } catch {
    // Fall back to original thumbnail if ffmpeg JPEG conversion fails
  }
  return sourcePath;
}

export const TUNNEL_URL_SETTING_KEY = "worker.activeTunnelUrl";
export const TUNNEL_STATUS_SETTING_KEY = "worker.tunnelStatus";

export function extractTryCloudflareUrl(text: string): string | null {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
  return match ? match[0] : null;
}

export function isCloudflaredRateLimited(text: string): boolean {
  return /\bstatus\s*429\b|\b429\s+too\s+many\s+requests\b/i.test(text);
}

export function computeTunnelRetryDelayMs(opts: {
  rateLimited: boolean;
  consecutiveRateLimits: number;
}): number {
  if (!opts.rateLimited) return 15_000;
  const minutes = Math.min(15, Math.max(1, opts.consecutiveRateLimits) * 5);
  return minutes * 60 * 1000;
}

export async function probePublicTunnelHealth(
  baseUrl: string,
  opts?: { timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<boolean> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  if (!cleanBase) return false;
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${cleanBase}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function parseByteRangeHeader(
  rangeHeader: string | undefined,
  totalSize: number
): { start: number; end: number } | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return null;
  }
  return { start, end };
}

async function resolveCloudflaredBinary(): Promise<string> {
  // Prefer system/Docker binary when installed (e.g. /usr/local/bin/cloudflared in Docker runner)
  if (fs.existsSync("/usr/local/bin/cloudflared")) {
    return "/usr/local/bin/cloudflared";
  }
  const cf = await import("cloudflared");
  if (fs.existsSync(/*turbopackIgnore: true*/ cf.bin)) {
    return cf.bin;
  }
  return cf.install(cf.bin);
}

async function persistTunnelState(status: string, url: string) {
  await Promise.all([
    prisma.appSetting
      .upsert({
        where: { key: TUNNEL_STATUS_SETTING_KEY },
        create: { key: TUNNEL_STATUS_SETTING_KEY, value: status },
        update: { value: status },
      })
      .catch(() => null),
    prisma.appSetting
      .upsert({
        where: { key: TUNNEL_URL_SETTING_KEY },
        create: { key: TUNNEL_URL_SETTING_KEY, value: url },
        update: { value: url },
      })
      .catch(() => null),
  ]);
}

function pipeFileSafely(
  fullPath: string,
  res: http.ServerResponse,
  range?: { start: number; end: number }
) {
  const stream = range
    ? fs.createReadStream(/*turbopackIgnore: true*/ fullPath, {
        start: range.start,
        end: range.end,
      })
    : fs.createReadStream(/*turbopackIgnore: true*/ fullPath);

  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500).end("Stream read error");
    } else {
      res.destroy();
    }
  });
  res.on("close", () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  });
  stream.pipe(res);
}

export function createSignedMediaHttpServer(
  port: number,
  onListenError?: (err: Error) => void
): http.Server {
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        if (!req.url || (req.method !== "GET" && req.method !== "HEAD")) {
          res.writeHead(405).end();
          return;
        }
        let url: URL;
        try {
          url = new URL(req.url, `http://127.0.0.1:${port}`);
        } catch {
          res.writeHead(400).end("Malformed URL");
          return;
        }
        if (url.pathname === "/health") {
          res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
          return;
        }

        const match = /^\/media\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
        if (!match) {
          res.writeHead(404).end();
          return;
        }
        const assetId = match[1];
        const kind = url.searchParams.get("kind") ?? "";
        const ok = verifySignedMediaAsset(
          assetId,
          url.searchParams.get("expires"),
          url.searchParams.get("signature"),
          kind
        );
        if (!ok) {
          res.writeHead(403).end("Invalid or expired signature");
          return;
        }

        const video = await prisma.video.findUnique({ where: { id: assetId } });
        if (!video) {
          res.writeHead(404).end();
          return;
        }
        let fullPath: string | null = null;
        if (kind === "cover") {
          const rawCoverPath = video.thumbnail9x16Path
            ? resolveSafeMediaPath(video.thumbnail9x16Path)
            : null;
          fullPath =
            rawCoverPath && fs.existsSync(/*turbopackIgnore: true*/ rawCoverPath)
              ? await ensureJpegCover(rawCoverPath, assetId)
              : null;
        } else if (kind === "ig-hd") {
          const candidatePath = resolveSafeMediaPath(`derivatives/ig-hd-${assetId}.mp4`);
          fullPath = fs.existsSync(/*turbopackIgnore: true*/ candidatePath)
            ? candidatePath
            : resolveVideoMediaFilePath(video.storagePath, video.sourceProjectSlug);
        } else {
          fullPath = resolveVideoMediaFilePath(video.storagePath, video.sourceProjectSlug);
        }
        if (!fullPath) {
          res.writeHead(404).end();
          return;
        }
        let stat: fs.Stats;
        try {
          stat = fs.statSync(/*turbopackIgnore: true*/ fullPath);
        } catch {
          res.writeHead(404).end();
          return;
        }
        if (!stat.isFile()) {
          res.writeHead(404).end();
          return;
        }
        const mimeType = detectMimeType(fullPath);
        const range = parseByteRangeHeader(req.headers.range, stat.size);

        if (range) {
          const chunkLen = range.end - range.start + 1;
          res.writeHead(206, {
            "Content-Type": mimeType,
            "Content-Length": String(chunkLen),
            "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=300",
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          pipeFileSafely(fullPath, res, range);
          return;
        }

        res.writeHead(200, {
          "Content-Type": mimeType,
          "Content-Length": String(stat.size),
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=300",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        pipeFileSafely(fullPath, res);
      } catch (err) {
        console.error("[worker] Signed media request failed:", err);
        if (!res.headersSent) {
          res.writeHead(500).end("Internal server error");
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    })();
  });

  server.on("error", (err) => {
    console.error(`[worker] Signed media server error on 127.0.0.1:${port}:`, err.message);
    onListenError?.(err);
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(
      `[worker] Isolated signed-media server listening on 127.0.0.1:${port}`
    );
  });
  return server;
}

export class ManagedMediaTunnel {
  private readonly port: number;
  private mediaServer: http.Server | null = null;
  private child: ChildProcess | null = null;
  private activeUrl = "";
  private starting = false;
  private desiredEnabled = false;
  private nextRetryAt = 0;
  private consecutiveRateLimits = 0;
  private lastHealthCheckAt = 0;
  private consecutiveHealthFailures = 0;

  constructor(port: number) {
    this.port = port;
  }

  async syncDesiredState(opts: {
    enabled: boolean;
    manualPublicBaseUrl: string;
  }): Promise<void> {
    const manualUrl = opts.manualPublicBaseUrl.trim();
    const shouldServeMedia = opts.enabled || Boolean(manualUrl);
    const shouldRunQuickTunnel = opts.enabled && !manualUrl;
    this.desiredEnabled = shouldRunQuickTunnel;

    if (shouldServeMedia) {
      if (!this.mediaServer) {
        this.mediaServer = createSignedMediaHttpServer(this.port, () => {
          this.mediaServer = null;
        });
      }
    } else if (this.mediaServer) {
      this.mediaServer.close();
      this.mediaServer = null;
    }

    if (manualUrl) {
      if (this.child) {
        this.killChild();
      }
      if (this.activeUrl !== manualUrl) {
        this.activeUrl = manualUrl;
        await persistTunnelState("CUSTOM_URL", manualUrl);
      }
      return;
    }

    if (!shouldRunQuickTunnel) {
      if (this.child || this.activeUrl) {
        this.killChild();
        this.activeUrl = "";
        await persistTunnelState("OFF", "");
      }
      return;
    }

    // Desired: quick tunnel ON
    if (this.child) {
      if (this.activeUrl) {
        const checkIntervalMs = this.consecutiveHealthFailures > 0 ? 10_000 : 60_000;
        if (Date.now() - this.lastHealthCheckAt >= checkIntervalMs) {
          this.lastHealthCheckAt = Date.now();
          const healthy = await probePublicTunnelHealth(this.activeUrl);
          if (healthy) {
            this.consecutiveHealthFailures = 0;
          } else {
            this.consecutiveHealthFailures += 1;
            if (this.consecutiveHealthFailures >= 2) {
              console.warn(
                `[worker] Cloudflare quick tunnel became unreachable (${this.activeUrl}); restarting cloudflared.`
              );
              this.killChild();
              this.activeUrl = "";
              this.consecutiveHealthFailures = 0;
              this.nextRetryAt = 0;
              await persistTunnelState("STARTING", "");
            }
          }
        }
      }
      if (this.child) return;
    }
    if (this.starting) return;
    if (Date.now() < this.nextRetryAt) return;

    this.starting = true;
    await persistTunnelState("STARTING", "");

    try {
      const binPath = await resolveCloudflaredBinary();
      if (!this.desiredEnabled) {
        this.starting = false;
        await persistTunnelState("OFF", "");
        return;
      }

      const proc = spawn(
        binPath,
        [
          "tunnel",
          "--no-autoupdate",
          "--url",
          `http://127.0.0.1:${this.port}`,
        ],
        {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        }
      );

      this.child = proc;
      this.starting = false;
      let sawRateLimit = false;

      const onOutput = (chunk: Buffer) => {
        if (this.child !== proc) return;
        const text = chunk.toString("utf8");
        if (isCloudflaredRateLimited(text)) {
          sawRateLimit = true;
        }
        const foundUrl = extractTryCloudflareUrl(text);
        if (foundUrl && foundUrl !== this.activeUrl) {
          this.activeUrl = foundUrl;
          this.lastHealthCheckAt = Date.now();
          this.consecutiveHealthFailures = 0;
          this.consecutiveRateLimits = 0;
          this.nextRetryAt = 0;
          console.log(`[worker] Cloudflare quick tunnel online: ${foundUrl}`);
          void persistTunnelState("ONLINE", foundUrl);
        }
      };

      proc.stdout?.on("data", onOutput);
      proc.stderr?.on("data", onOutput);

      proc.on("error", (err) => {
        if (this.child !== proc) return;
        console.error("[worker] cloudflared process error:", err.message);
        this.child = null;
        this.activeUrl = "";
        this.nextRetryAt =
          Date.now() +
          computeTunnelRetryDelayMs({ rateLimited: false, consecutiveRateLimits: 0 });
        void persistTunnelState(`ERROR: ${err.message.slice(0, 120)}`, "");
      });

      proc.on("exit", (code) => {
        if (this.child !== proc) return;
        this.child = null;
        this.activeUrl = "";
        if (this.desiredEnabled) {
          if (sawRateLimit) {
            this.consecutiveRateLimits += 1;
            const delayMs = computeTunnelRetryDelayMs({
              rateLimited: true,
              consecutiveRateLimits: this.consecutiveRateLimits,
            });
            const delayMin = Math.round(delayMs / 60_000);
            this.nextRetryAt = Date.now() + delayMs;
            console.warn(
              `[worker] Cloudflare quick tunnel rate limited (429); backing off ${delayMin}m.`
            );
            void persistTunnelState(
              `ERROR: Cloudflare quick tunnel rate limited (429) — retrying in ${delayMin}m`,
              ""
            );
          } else {
            this.nextRetryAt =
              Date.now() +
              computeTunnelRetryDelayMs({ rateLimited: false, consecutiveRateLimits: 0 });
            console.warn(`[worker] cloudflared exited (code=${code}); will retry shortly.`);
            void persistTunnelState("STARTING", "");
          }
        } else {
          void persistTunnelState("OFF", "");
        }
      });
    } catch (err) {
      this.starting = false;
      this.nextRetryAt =
        Date.now() +
        computeTunnelRetryDelayMs({ rateLimited: false, consecutiveRateLimits: 0 });
      const msg = err instanceof Error ? err.message : "Failed to start cloudflared";
      console.error("[worker] Failed to launch cloudflared:", msg);
      await persistTunnelState(`ERROR: ${msg.slice(0, 120)}`, "");
    }
  }

  private killChild() {
    if (!this.child) return;
    try {
      this.child.kill();
    } catch {
      // ignore already-exited child
    }
    this.child = null;
  }

  async stop(): Promise<void> {
    this.desiredEnabled = false;
    this.killChild();
    if (this.mediaServer) {
      this.mediaServer.close();
      this.mediaServer = null;
    }
    this.activeUrl = "";
    await persistTunnelState("OFF", "");
  }
}
