import fs from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth";
import { detectMimeType, resolveSafeMediaPath } from "@/lib/media/ffprobe";
import {
  isZeroCopyHubzStoragePath,
  resolveVideoMediaFilePath,
} from "@/features/hubz-importer/scanner";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { path: segments } = await context.params;
  const relPath = segments.join("/");
  let fullPath: string | null;
  try {
    fullPath = isZeroCopyHubzStoragePath(relPath)
      ? resolveVideoMediaFilePath(relPath)
      : resolveSafeMediaPath(relPath);
  } catch {
    return NextResponse.json({ error: "Forbidden path" }, { status: 403 });
  }

  if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const stat = fs.statSync(fullPath);
  const mimeType = detectMimeType(fullPath);
  const range = request.headers.get("range");

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      return new NextResponse(null, { status: 416 });
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      return new NextResponse(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${stat.size}` },
      });
    }
    const stream = fs.createReadStream(fullPath, { start, end });
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        "Content-Type": mimeType,
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = fs.createReadStream(fullPath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(stat.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=300",
    },
  });
}
