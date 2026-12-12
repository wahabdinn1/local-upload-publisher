import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildFacebookPageVideoFinishParams,
  buildFacebookReelFinishParams,
  parseSavedPageVideoSession,
  updateFacebookVideoMetadata,
} from "./facebook";
import {
  buildInstagramContainerParams,
  buildInstagramTunnelHdFfmpegArgs,
  computeInstagramEncodingTarget,
  isPublicPullFailureError,
  isRuploadSizeTimeoutError,
  needsInstagramNormalization,
  needsInstagramTunnelHdNormalization,
  pollInstagramContainerUntilReady,
} from "./instagram";
import { PlatformApiError } from "../publishing/retry";
import {
  classifyMetaGraphError,
  probeMetaRuploadProgress,
  uploadFileToMetaRupload,
} from "./meta-common";

test("classifyMetaGraphError separates transient rate limits, auth code 190, and hard validation errors", () => {
  const transient = classifyMetaGraphError(400, {
    error: { message: "Too many calls", code: 4, is_transient: true },
  });
  assert.equal(transient.retryable, true);
  assert.equal(transient.isAuthExpired, false);

  const authExpired = classifyMetaGraphError(400, {
    error: { message: "Session has expired", code: 190, error_subcode: 463 },
  });
  assert.equal(authExpired.retryable, false);
  assert.equal(authExpired.isAuthExpired, true);

  const validation = classifyMetaGraphError(400, {
    error: { message: "Video duration must be <= 90s", code: 100 },
  });
  assert.equal(validation.retryable, false);
  assert.equal(validation.isAuthExpired, false);

  const ruploadDebug = classifyMetaGraphError(400, {
    debug_info: {
      type: "OffsetInvalidError",
      message: "Offset 0 does not match server offset 12345",
      retriable: false,
    },
  });
  assert.equal(ruploadDebug.retryable, false);
  assert.equal(ruploadDebug.code, "META_RUPLOAD_OFFSETINVALIDERROR");
  assert.ok(ruploadDebug.message.includes("OffsetInvalidError"));
});

test("buildFacebookReelFinishParams schedules natively in 10m-29d window and publishes immediately otherwise", () => {
  const nowMs = Date.parse("2026-11-25T10:00:00.000Z");

  const scheduled = buildFacebookReelFinishParams(
    {
      videoId: "vid-1",
      title: "Reel Title",
      caption: "Hello Reel #Reels",
      attributionText: "Music CC BY 3.0",
      scheduledAt: new Date(nowMs + 2 * 60 * 60 * 1000),
    },
    nowMs
  );
  assert.equal(scheduled.video_state, "SCHEDULED");
  assert.equal(
    scheduled.scheduled_publish_time,
    Math.floor((nowMs + 2 * 60 * 60 * 1000) / 1000)
  );
  assert.ok(scheduled.description.includes("Music CC BY 3.0"));

  const immediate = buildFacebookReelFinishParams(
    {
      videoId: "vid-2",
      title: null,
      caption: "Publish now\n\nMusic CC BY 3.0",
      attributionText: "Music CC BY 3.0",
      scheduledAt: new Date(nowMs + 60 * 1000),
    },
    nowMs
  );
  assert.equal(immediate.video_state, "PUBLISHED");
  assert.equal(immediate.scheduled_publish_time, undefined);
  assert.equal(immediate.description.split("Music CC BY 3.0").length - 1, 1);
});

test("buildFacebookPageVideoFinishParams sets published=false + scheduled_publish_time for future schedule", () => {
  const nowMs = Date.parse("2026-11-25T10:00:00.000Z");
  const future = new Date(nowMs + 24 * 60 * 60 * 1000);
  const params = buildFacebookPageVideoFinishParams(
    {
      uploadSessionId: "sess-1",
      title: "Longer than 90s video",
      caption: "Full story",
      attributionText: null,
      scheduledAt: future,
    },
    nowMs
  );
  assert.equal(params.published, false);
  assert.equal(params.scheduled_publish_time, Math.floor(future.getTime() / 1000));
});

test("uploadFileToMetaRupload slices from mid-file offset and sends OAuth + offset + file_size headers", async () => {
  const tmpFile = path.join(os.tmpdir(), `hubz-meta-rupload-${Date.now()}.bin`);
  const payload = Buffer.alloc(1024, 0x42);
  fs.writeFileSync(tmpFile, payload);

  try {
    let capturedOffset: string | null = null;
    let capturedFileSize: string | null = null;
    let capturedAuth: string | null = null;
    let capturedBodyLen = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      capturedOffset = headers.get("offset");
      capturedFileSize = headers.get("file_size");
      capturedAuth = headers.get("authorization");
      const body = init?.body;
      if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
        capturedBodyLen = body.byteLength;
      } else if (body && typeof (body as ReadableStream<Uint8Array>).getReader === "function") {
        const reader = (body as ReadableStream<Uint8Array>).getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          capturedBodyLen += value.byteLength;
        }
      }
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const progressUpdates: number[] = [];
    await uploadFileToMetaRupload({
      uploadUrl: "https://rupload.facebook.com/ig-api-upload/v22.0/container-1",
      filePath: tmpFile,
      totalBytes: payload.byteLength,
      startOffset: 256,
      accessToken: "EAA_TOKEN",
      fetchImpl: fakeFetch,
      onProgress: (bytesUploaded) => {
        progressUpdates.push(bytesUploaded);
      },
    });

    assert.equal(capturedAuth, "OAuth EAA_TOKEN");
    assert.equal(capturedOffset, "256");
    assert.equal(capturedFileSize, "1024");
    assert.equal(capturedBodyLen, 768);
    assert.ok(progressUpdates.includes(1024));
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test("uploadFileToMetaRupload default node:http path streams with backpressure and exact headers", async () => {
  const tmpFile = path.join(os.tmpdir(), `hubz-meta-node-http-${Date.now()}.bin`);
  const payload = Buffer.alloc(300 * 1024, 0x5a);
  fs.writeFileSync(tmpFile, payload);

  let receivedAuth: string | undefined;
  let receivedOffset: string | undefined;
  let receivedFileSize: string | undefined;
  let receivedBytes = 0;

  const server = http.createServer((req, res) => {
    receivedAuth = req.headers.authorization;
    receivedOffset = req.headers.offset as string | undefined;
    receivedFileSize = req.headers.file_size as string | undefined;
    req.on("data", (chunk: Buffer) => {
      receivedBytes += chunk.byteLength;
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const progressMarks: number[] = [];
    const result = await uploadFileToMetaRupload({
      uploadUrl: `http://127.0.0.1:${address.port}/upload`,
      filePath: tmpFile,
      totalBytes: payload.byteLength,
      startOffset: 64 * 1024,
      accessToken: "EAA_LIVE",
      onProgress: (uploaded) => {
        progressMarks.push(uploaded);
      },
    });

    assert.equal(result.success, true);
    assert.equal(receivedAuth, "OAuth EAA_LIVE");
    assert.equal(receivedOffset, String(64 * 1024));
    assert.equal(receivedFileSize, String(payload.byteLength));
    assert.equal(receivedBytes, payload.byteLength - 64 * 1024);
    assert.equal(progressMarks.at(-1), payload.byteLength);
  } finally {
    server.close();
    fs.rmSync(tmpFile, { force: true });
  }
});

test("buildInstagramContainerParams builds resumable REELS payload and pollInstagramContainerUntilReady waits until FINISHED", async () => {
  const params = buildInstagramContainerParams({
    caption: "IG Reel caption #shorts",
    attributionText: "Audio CC BY 3.0",
    shareToFeed: true,
    thumbOffsetMs: 1500,
  });
  assert.equal(params.media_type, "REELS");
  assert.equal(params.upload_type, "resumable");
  assert.equal(params.share_to_feed, "true");
  assert.equal(params.thumb_offset, "1500");
  assert.ok(params.caption.includes("Audio CC BY 3.0"));

  let polls = 0;
  const fakeFetch: typeof fetch = async () => {
    polls += 1;
    const statusCode = polls < 2 ? "IN_PROGRESS" : "FINISHED";
    return new Response(JSON.stringify({ status_code: statusCode }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await pollInstagramContainerUntilReady({
    containerId: "ig-cont-1",
    accessToken: "EAA_TOKEN",
    graphVersion: "v22.0",
    pollIntervalMs: 1,
    maxPolls: 5,
    fetchImpl: fakeFetch,
  });
  assert.equal(polls, 2);
});

test("needsInstagramNormalization flags >4.2MB or yuvj420p files and computeInstagramEncodingTarget adapts bitrate to stay under 30s rupload window", () => {
  assert.equal(
    needsInstagramNormalization({
      sizeBytes: 72_681_317,
      videoPixFmt: "yuvj420p",
      videoCodec: "h264",
      audioCodec: "aac",
      audioBitrate: 196_980,
      videoDurationSec: 65.866,
      audioDurationSec: 65.877,
    }),
    true
  );

  assert.equal(
    needsInstagramNormalization({
      sizeBytes: 3_500_000,
      videoPixFmt: "yuv420p",
      videoCodec: "h264",
      audioCodec: "aac",
      audioBitrate: 96_000,
      videoDurationSec: 60.0,
      audioDurationSec: 60.01,
    }),
    false
  );

  const profile65s = computeInstagramEncodingTarget(65_000);
  assert.ok(profile65s.videoMaxrateKbps >= 350 && profile65s.videoMaxrateKbps <= 550);
  assert.ok(profile65s.scaleFilter.includes("720:1280"));

  const profile95s = computeInstagramEncodingTarget(95_000);
  assert.ok(profile95s.videoMaxrateKbps >= 240 && profile95s.videoMaxrateKbps < profile65s.videoMaxrateKbps);
  assert.ok(profile95s.scaleFilter.includes("540:960"));
  assert.equal(profile95s.resolutionLabel, "540p");

  // Fast link caps direct rupload at 10 MB (~8s transfer) to avoid Meta's ~30s rupload edge timeout
  const fast125s = computeInstagramEncodingTarget(125_000, 2_670_000);
  assert.equal(fast125s.targetBytes, 10 * 1024 * 1024);
  assert.equal(fast125s.resolutionLabel, "720p");
  assert.ok(fast125s.scaleFilter.includes("720:1280"));
  assert.ok(fast125s.videoMaxrateKbps >= 500 && fast125s.videoMaxrateKbps <= 700);

  const fast45s = computeInstagramEncodingTarget(45_000, 2_670_000);
  assert.equal(fast45s.resolutionLabel, "1080p");
  assert.ok(fast45s.scaleFilter.includes("1080:1920"));
  assert.equal(fast45s.audioBitrateKbps, 128);

  const slow500k = computeInstagramEncodingTarget(110_000, 500_000);
  assert.ok(slow500k.targetBytes <= 4.2 * 1024 * 1024);
});

test("needsInstagramTunnelHdNormalization flags Remotion yuvj420p/bt470bg/>8Mbps/193k audio and builds 1080p sweet-spot ffmpeg args", () => {
  assert.equal(
    needsInstagramTunnelHdNormalization({
      sizeBytes: 98_941_471,
      width: 1080,
      height: 1920,
      videoCodec: "h264",
      videoPixFmt: "yuvj420p",
      colorRange: "pc",
      colorSpace: "bt470bg",
      videoBitrate: 9_087_823,
      audioCodec: "aac",
      audioBitrate: 193_431,
      audioSampleRate: 48_000,
    }),
    true
  );

  assert.equal(
    needsInstagramTunnelHdNormalization({
      sizeBytes: 38_000_000,
      width: 1080,
      height: 1920,
      videoCodec: "h264",
      videoPixFmt: "yuv420p",
      colorRange: "tv",
      colorSpace: "bt709",
      videoBitrate: 5_200_000,
      audioCodec: "aac",
      audioBitrate: 128_000,
      audioSampleRate: 48_000,
      videoDurationSec: 60.0,
      audioDurationSec: 60.01,
    }),
    false
  );

  const args60s = buildInstagramTunnelHdFfmpegArgs("in.mp4", "out.mp4", 60_000);
  assert.ok(args60s.includes("21"));
  const maxrate60Idx = args60s.indexOf("-maxrate");
  assert.ok(maxrate60Idx >= 0);
  const maxrate60Val = Number.parseInt(args60s[maxrate60Idx + 1], 10);
  assert.ok(maxrate60Val >= 3200 && maxrate60Val <= 3500);
  assert.ok(args60s.includes("bt709"));
  assert.ok(args60s.includes("128k"));
  assert.ok(args60s.includes("48000"));
  assert.ok(args60s.includes("+faststart"));
  assert.ok(args60s.includes("-use_editlist"));

  const args110s = buildInstagramTunnelHdFfmpegArgs("in.mp4", "out.mp4", 110_800);
  assert.ok(args110s.includes("22"));
  const maxrateIdx = args110s.indexOf("-maxrate");
  assert.ok(maxrateIdx >= 0);
  const maxrateVal = Number.parseInt(args110s[maxrateIdx + 1], 10);
  assert.ok(maxrateVal >= 1600 && maxrateVal <= 2000);

  assert.equal(
    isRuploadSizeTimeoutError(
      new PlatformApiError({
        message: "Meta rupload binary transfer failed: ProcessingFailedError: Request processing failed",
        code: "META_RUPLOAD_PROCESSINGFAILEDERROR",
        retryable: true,
      })
    ),
    true
  );
  assert.equal(
    isRuploadSizeTimeoutError(
      new PlatformApiError({
        message: "Invalid OAuth access token",
        code: "META_190",
        retryable: false,
      })
    ),
    false
  );
});

test("isPublicPullFailureError detects Instagram 2207077 container errors and ignores auth/rate errors", () => {
  assert.equal(
    isPublicPullFailureError(
      new PlatformApiError({
        message: "Instagram container failed processing (ERROR: Error: Media upload has failed with error code 2207077).",
        code: "IG_CONTAINER_ERROR",
        retryable: false,
      })
    ),
    true
  );
  assert.equal(
    isPublicPullFailureError(
      new PlatformApiError({
        message: "Session has expired",
        code: "META_190",
        retryable: false,
      })
    ),
    false
  );
  assert.equal(isPublicPullFailureError(new Error("generic error")), false);
});

test("probeMetaRuploadProgress flags expired sessions on 404/410 or EXPIRED status", async () => {
  const gone = await probeMetaRuploadProgress({
    nodeId: "vid-dead",
    accessToken: "EAA_TOKEN",
    graphVersion: "v22.0",
    fetchImpl: async () => new Response("Not found", { status: 404 }),
  });
  assert.equal(gone.expired, true);
  assert.equal(gone.uploadComplete, false);

  const expiredStatus = await probeMetaRuploadProgress({
    nodeId: "vid-expired",
    accessToken: "EAA_TOKEN",
    graphVersion: "v22.0",
    fetchImpl: async () =>
      new Response(JSON.stringify({ status_code: "EXPIRED" }), { status: 200 }),
  });
  assert.equal(expiredStatus.expired, true);

  const partial = await probeMetaRuploadProgress({
    nodeId: "vid-partial",
    accessToken: "EAA_TOKEN",
    graphVersion: "v22.0",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: { uploading_phase: { status: "in_progress", bytes_transferred: 4096 } },
        }),
        { status: 200 }
      ),
  });
  assert.equal(partial.expired, false);
  assert.equal(partial.bytesTransferred, 4096);
});

test("parseSavedPageVideoSession restores valid Page Video chunk session and rejects mismatched size", () => {
  const raw = JSON.stringify({
    mode: "VIDEO",
    uploadSessionId: "sess_99",
    videoId: "fb_vid_1",
    startOffset: 1024,
    endOffset: 4096,
    fileSize: 8192,
  });

  const valid = parseSavedPageVideoSession(raw, 8192);
  assert.deepEqual(valid, {
    mode: "VIDEO",
    uploadSessionId: "sess_99",
    videoId: "fb_vid_1",
    startOffset: 1024,
    endOffset: 4096,
    fileSize: 8192,
  });

  assert.equal(parseSavedPageVideoSession(raw, 9999), null);
  assert.equal(parseSavedPageVideoSession("not-json", 8192), null);
});

test("updateFacebookVideoMetadata posts title and description with attributionText to Graph API video node", async () => {
  let capturedUrl = "";
  let capturedMethod = "";
  let capturedBody = "";

  await updateFacebookVideoMetadata({
    videoId: "fb_vid_777",
    accessToken: "EAA_PAGE",
    graphVersion: "v22.0",
    title: "Updated FB Title",
    description: "Updated FB Description",
    attributionText: "Audio CC BY 3.0",
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedMethod = String(init?.method ?? "");
      capturedBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  });

  const capturedParams = new URLSearchParams(capturedBody);
  assert.equal(capturedMethod, "POST");
  assert.equal(capturedUrl, "https://graph.facebook.com/v22.0/fb_vid_777");
  assert.equal(capturedParams.get("title"), "Updated FB Title");
  assert.equal(capturedParams.get("description"), "Updated FB Description\n\nAudio CC BY 3.0");
  assert.equal(capturedParams.get("access_token"), "EAA_PAGE");
});
