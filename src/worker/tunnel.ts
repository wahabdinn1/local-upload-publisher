import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { verifySignedMediaAsset } from "../lib/crypto";
import { detectMimeType, resolveSafeMediaPath } from "../lib/media/ffprobe";
import { prisma } from "../lib/prisma";

export const TUNNEL_URL_SETTING_KEY = "worker.activeTunnelUrl";
export const TUNNEL_STATUS_SETTING_KEY = "worker.tunnelStatus";

export function extractTryCloudflareUrl(text: string): string | null {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
  return match ? match[0] : null;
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

export function createSignedMediaHttpServer(port: number): http.Server {
  const server = http.createServer(async (req, res) => {
    if (!req.url || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(405).end();
      return;
    }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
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
    const ok = verifySignedMediaAsset(
      assetId,
      url.searchParams.get("expires"),
      url.searchParams.get("signature")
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
    const kind = url.searchParams.get("kind");
    let rel: string | null = video.storagePath;
    if (kind === "cover") {
      rel = video.thumbnail9x16Path;
    } else if (kind === "ig-hd") {
      const candidateRel = `derivatives/ig-hd-${assetId}.mp4`;
      const candidatePath = resolveSafeMediaPath(candidateRel);
      rel = fs.existsSync(/*turbopackIgnore: true*/ candidatePath)
        ? candidateRel
        : video.storagePath;
    }
    if (!rel) {
      res.writeHead(404).end();
      return;
    }

    const fullPath = resolveSafeMediaPath(rel);
    if (!fs.existsSync(/*turbopackIgnore: true*/ fullPath)) {
      res.writeHead(404).end();
      return;
    }
    const stat = fs.statSync(/*turbopackIgnore: true*/ fullPath);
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
      fs.createReadStream(/*turbopackIgnore: true*/ fullPath, {
        start: range.start,
        end: range.end,
      }).pipe(res);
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
    fs.createReadStream(/*turbopackIgnore: true*/ fullPath).pipe(res);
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
  private lastFailedAt = 0;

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
        this.mediaServer = createSignedMediaHttpServer(this.port);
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
    if (this.child || this.starting) return;
    if (Date.now() - this.lastFailedAt < 15_000) return;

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

      const onOutput = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        const foundUrl = extractTryCloudflareUrl(text);
        if (foundUrl && foundUrl !== this.activeUrl) {
          this.activeUrl = foundUrl;
          console.log(`[worker] Cloudflare quick tunnel online: ${foundUrl}`);
          void persistTunnelState("ONLINE", foundUrl);
        }
      };

      proc.stdout?.on("data", onOutput);
      proc.stderr?.on("data", onOutput);

      proc.on("error", (err) => {
        console.error("[worker] cloudflared process error:", err.message);
        this.child = null;
        this.activeUrl = "";
        this.lastFailedAt = Date.now();
        void persistTunnelState(`ERROR: ${err.message.slice(0, 120)}`, "");
      });

      proc.on("exit", (code) => {
        if (this.child === proc) {
          this.child = null;
        }
        this.activeUrl = "";
        if (this.desiredEnabled) {
          this.lastFailedAt = Date.now();
          console.warn(`[worker] cloudflared exited (code=${code}); will retry shortly.`);
          void persistTunnelState("STARTING", "");
        } else {
          void persistTunnelState("OFF", "");
        }
      });
    } catch (err) {
      this.starting = false;
      this.lastFailedAt = Date.now();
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
