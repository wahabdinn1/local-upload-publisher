import fs from "node:fs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { resolveSafeMediaPath } from "@/lib/media/ffprobe";
import { getValidGoogleAccessToken } from "@/lib/oauth/google";
import { getValidMetaAccountToken } from "@/lib/oauth/meta";
import { resolveAllowedThumbnailRelPath } from "@/features/hubz-importer/parser";
import { prisma } from "@/lib/prisma";
import { safeJsonParse } from "@/lib/utils";
import {
  appendMetadataChangelog,
  computeMetadataDiff,
  type MetadataChangelogEntry,
  type RemoteEditablePlatform,
  resolveKitExperimentLabels,
} from "@/features/history/metadata-sync";
import { updateFacebookVideoMetadata } from "@/server/platforms/facebook";
import { sanitizeYouTubeTags, updateYouTubeVideoMetadata } from "@/server/platforms/youtube";

const remoteMetadataSchema = z.object({
  title: z.string().nullable().optional(),
  caption: z.string().min(1, "Description/caption is required.").max(5000),
  tags: z.array(z.string()).optional(),
  reuploadThumbnail: z.boolean().optional(),
  thumbnailPath: z.string().optional(),
  source: z.enum(["manual", "kit_sync"]).optional(),
});

async function resolvePlatformAccountId(
  currentAccountId: string | null,
  platform: RemoteEditablePlatform
): Promise<string | null> {
  if (currentAccountId) return currentAccountId;
  const fallback = await prisma.connectedAccount.findFirst({
    where: { platform, status: "CONNECTED" },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  return fallback?.id ?? null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireApiAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = remoteMetadataSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid metadata payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const job = await prisma.publishJob.findUnique({
    where: { id },
    include: {
      video: {
        select: {
          thumbnail16x9Path: true,
          thumbnail9x16Path: true,
          importedKitJson: true,
        },
      },
    },
  });
  if (!job) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  if (job.status !== "PUBLISHED" && job.status !== "PLATFORM_SCHEDULED") {
    return NextResponse.json(
      { error: "Only published or platform-scheduled jobs can update live platform metadata." },
      { status: 409 }
    );
  }
  if (!job.remotePostId) {
    return NextResponse.json(
      { error: "This job does not have a remote platform video ID." },
      { status: 400 }
    );
  }
  if (job.platform !== "YOUTUBE" && job.platform !== "FACEBOOK") {
    return NextResponse.json(
      { error: `${job.platform} API does not support editing metadata after publish.` },
      { status: 400 }
    );
  }

  const platform: RemoteEditablePlatform = job.platform;
  const isYouTube = platform === "YOUTUBE";
  const startedAt = Date.now();
  const currentOpts = safeJsonParse<Record<string, unknown>>(job.platformOptionsJson) ?? {};
  const cleanCaption = parsed.data.caption.trim();
  const cleanTitle = parsed.data.title?.trim() || null;

  if (isYouTube) {
    if (!cleanTitle) {
      return NextResponse.json({ error: "YouTube title is required." }, { status: 400 });
    }
    if (cleanTitle.length > 100) {
      return NextResponse.json(
        { error: `YouTube title max length is 100 characters (currently ${cleanTitle.length}).` },
        { status: 400 }
      );
    }
  } else if (cleanTitle && cleanTitle.length > 255) {
    return NextResponse.json(
      { error: `Facebook title max length is 255 characters (currently ${cleanTitle.length}).` },
      { status: 400 }
    );
  }

  const accountId = await resolvePlatformAccountId(job.accountId, platform);
  if (!accountId) {
    return NextResponse.json(
      {
        error: isYouTube
          ? "No connected YouTube channel found. Reconnect in Accounts."
          : "No connected Facebook Page found. Reconnect Meta in Accounts.",
      },
      { status: 400 }
    );
  }

  const prevTags =
    isYouTube && Array.isArray(currentOpts.tags) ? sanitizeYouTubeTags(currentOpts.tags) : [];
  const nextTags =
    isYouTube && parsed.data.tags !== undefined
      ? sanitizeYouTubeTags(parsed.data.tags)
      : isYouTube && prevTags.length > 0
        ? prevTags
        : undefined;

  let thumbPath: string | null = null;
  let chosenThumbRel: string | null = null;
  if (isYouTube && parsed.data.reuploadThumbnail) {
    if (parsed.data.thumbnailPath?.trim()) {
      const validated = resolveAllowedThumbnailRelPath(job.video, parsed.data.thumbnailPath);
      if (!validated) {
        return NextResponse.json(
          { error: "Selected thumbnail does not belong to this video." },
          { status: 400 }
        );
      }
      chosenThumbRel = validated;
    } else {
      chosenThumbRel =
        resolveAllowedThumbnailRelPath(job.video, currentOpts.thumbnailPath) ||
        job.video.thumbnail16x9Path ||
        job.video.thumbnail9x16Path;
    }
    if (chosenThumbRel) {
      const candidate = resolveSafeMediaPath(chosenThumbRel);
      if (fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
        thumbPath = candidate;
      }
    }
    if (!thumbPath) {
      return NextResponse.json(
        { error: "Local thumbnail file not found on disk. Refresh the kit in Library first." },
        { status: 400 }
      );
    }
  }

  let thumbnailNote: string | null = null;
  try {
    if (isYouTube) {
      const { accessToken } = await getValidGoogleAccessToken(accountId);
      const res = await updateYouTubeVideoMetadata({
        videoId: job.remotePostId,
        accessToken,
        title: cleanTitle!,
        description: cleanCaption,
        attributionText: job.attributionText,
        tags: nextTags,
        categoryId:
          typeof currentOpts.categoryId === "string" ? currentOpts.categoryId : undefined,
        defaultLanguage:
          typeof currentOpts.defaultLanguage === "string"
            ? currentOpts.defaultLanguage
            : undefined,
        thumbnailPath: thumbPath,
      });
      thumbnailNote = res.thumbnailNote;
    } else {
      const { accessToken } = await getValidMetaAccountToken(accountId, "FACEBOOK");
      await updateFacebookVideoMetadata({
        videoId: job.remotePostId,
        accessToken,
        graphVersion: getEnv().META_GRAPH_API_VERSION,
        title: cleanTitle,
        description: cleanCaption,
        attributionText: job.attributionText,
        accountId,
      });
    }
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : `Failed to update ${isYouTube ? "YouTube" : "Facebook"} video metadata.`,
      },
      { status: 502 }
    );
  }

  const diff = computeMetadataDiff(
    { title: job.title, caption: job.caption, ...(isYouTube ? { tags: prevTags } : {}) },
    {
      title: cleanTitle,
      caption: cleanCaption,
      ...(isYouTube ? { tags: nextTags ?? prevTags } : {}),
    },
    platform
  );
  const thumbnailUploaded = Boolean(thumbPath) && thumbnailNote === "Thumbnail uploaded";
  const changedFields: MetadataChangelogEntry["fields"] = [
    ...diff.changedFields,
    ...(thumbnailUploaded ? (["thumbnail"] as const) : []),
  ];
  const prevThumbRel =
    typeof currentOpts.thumbnailPath === "string" ? currentOpts.thumbnailPath : null;
  const beforeLabels = resolveKitExperimentLabels(job.video.importedKitJson, {
    title: job.title,
    thumbnailPath: prevThumbRel,
  });
  const afterLabels = resolveKitExperimentLabels(job.video.importedKitJson, {
    title: cleanTitle,
    thumbnailPath: thumbnailUploaded ? chosenThumbRel : prevThumbRel,
  });

  const nowIso = new Date().toISOString();
  const changelogEntry: MetadataChangelogEntry = {
    updatedAt: nowIso,
    source: parsed.data.source ?? "manual",
    fields: changedFields.length > 0 ? changedFields : ["caption"],
    before: {
      title: job.title,
      caption: job.caption,
      ...(isYouTube ? { tags: prevTags } : {}),
      ...(thumbnailUploaded && beforeLabels.thumbnailVariantLabel
        ? { thumbnailLabel: beforeLabels.thumbnailVariantLabel }
        : {}),
    },
    after: {
      title: cleanTitle,
      caption: cleanCaption,
      ...(isYouTube ? { tags: nextTags ?? prevTags } : {}),
      ...(thumbnailUploaded && afterLabels.thumbnailVariantLabel
        ? { thumbnailLabel: afterLabels.thumbnailVariantLabel }
        : {}),
    },
    ...(afterLabels.titleVariantLabel ? { titleVariantLabel: afterLabels.titleVariantLabel } : {}),
    ...(thumbnailUploaded && afterLabels.thumbnailVariantLabel
      ? { thumbnailVariantLabel: afterLabels.thumbnailVariantLabel }
      : {}),
    ...(thumbnailNote ? { note: thumbnailNote } : {}),
  };

  const nextOpts: Record<string, unknown> = {
    ...currentOpts,
    ...(isYouTube && nextTags !== undefined ? { tags: nextTags } : {}),
    ...(isYouTube && thumbnailUploaded && chosenThumbRel ? { thumbnailPath: chosenThumbRel } : {}),
    metadataUpdatedAt: nowIso,
    metadataChangelog: appendMetadataChangelog(currentOpts, changelogEntry),
  };
  const label = isYouTube ? "YouTube" : "Facebook";

  const [updated] = await prisma.$transaction([
    prisma.publishJob.update({
      where: { id: job.id },
      data: {
        title: cleanTitle,
        caption: cleanCaption,
        platformOptionsJson: JSON.stringify(nextOpts),
      },
    }),
    prisma.publishAttempt.create({
      data: {
        jobId: job.id,
        stage: "METADATA_UPDATE",
        status: "SUCCESS",
        durationMs: Date.now() - startedAt,
        sanitizedResponse: thumbnailNote
          ? `${label} metadata updated [${changelogEntry.fields.join(", ")}] (${thumbnailNote})`
          : `${label} metadata updated [${changelogEntry.fields.join(", ")}]`,
      },
    }),
  ]);

  return NextResponse.json({
    job: updated,
    changelogEntry,
    thumbnailUploaded,
    message: thumbnailNote
      ? `${label} metadata updated (${thumbnailNote}).`
      : `${label} metadata updated.`,
  });
}
