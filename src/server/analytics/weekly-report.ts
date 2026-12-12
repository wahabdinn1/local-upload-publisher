import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { prisma } from "@/lib/prisma";
import { classifyVelocity, toJakartaDateKey } from "./metrics";

function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
}

function minusDaysKey(dateKey: string, days: number): string {
  const dt = parseDateKey(dateKey);
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

function diffDays(fromKey: string, toKey: string): number {
  return Math.round((parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / 86400000);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function fmtDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "-";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

type ReportRow = {
  slug: string;
  title: string;
  days: number;
  deltaViews: number;
  viewsPerDay: number;
  avp: number | null;
  avgDur: number | null;
  deltaMinutes: number | null;
  klass: string;
};

/**
 * Generates the weekly analytics report (Sunday job): per-video YouTube
 * deltas vs ~7 days ago plus retention fields, classified against the
 * channel median velocity. Writes data/reports/weekly-<dateKey>.md once
 * per Jakarta calendar day (guarded by an AppSetting).
 */
export async function generateWeeklyReport(
  now: Date = new Date()
): Promise<{ filePath: string; dateKey: string; videos: number } | null> {
  const dateKey = toJakartaDateKey(now);

  const existing = await prisma.appSetting.findUnique({
    where: { key: "analytics.lastWeeklyReportDateKey" },
  });
  if (existing?.value === dateKey) return null;

  const jobs = await prisma.publishJob.findMany({
    where: { platform: "YOUTUBE", status: "PUBLISHED" },
    include: {
      video: { select: { sourceProjectSlug: true, originalName: true } },
      metricSnapshots: { orderBy: { dateKey: "asc" } },
    },
    orderBy: { scheduledAtUtc: "asc" },
  });

  const rows: ReportRow[] = [];
  for (const job of jobs) {
    const snaps = job.metricSnapshots;
    if (snaps.length === 0) continue;
    const latest = snaps[snaps.length - 1];
    const targetKey = minusDaysKey(latest.dateKey, 7);
    let baseline = snaps[0];
    for (const s of snaps) {
      if (s.dateKey <= targetKey) baseline = s;
    }
    const days = Math.max(1, diffDays(baseline.dateKey, latest.dateKey));
    const deltaViews = Math.max(0, latest.views - baseline.views);
    rows.push({
      slug: job.video.sourceProjectSlug || job.video.originalName,
      title: job.title ?? job.video.sourceProjectSlug ?? job.video.originalName,
      days,
      deltaViews,
      viewsPerDay: Math.round((deltaViews / days) * 10) / 10,
      avp: latest.avgViewPercentage ?? null,
      avgDur: latest.avgViewDurationSec ?? null,
      deltaMinutes:
        latest.estimatedMinutesWatched != null && baseline.estimatedMinutesWatched != null
          ? Math.max(0, Math.round(latest.estimatedMinutesWatched - baseline.estimatedMinutesWatched))
          : null,
      klass: "-",
    });
  }

  const medVel = median(rows.filter((r) => r.days >= 3).map((r) => r.viewsPerDay));
  for (const r of rows) {
    r.klass = r.days >= 3 ? classifyVelocity(r.viewsPerDay, r.deltaViews, medVel) : "-";
  }
  rows.sort((a, b) => b.deltaViews - a.deltaViews);

  const platformTotals = await prisma.publishJob.groupBy({
    by: ["platform"],
    where: { status: "PUBLISHED", platform: { in: ["INSTAGRAM", "FACEBOOK"] } },
    _count: { _all: true },
  });

  const lines: string[] = [
    `# Weekly Analytics Report - ${dateKey}`,
    "",
    `Generated: ${now.toISOString()} (Asia/Jakarta)`,
    "Note: YouTube Analytics data lags 1-3 days; retention fields reflect the latest successful extended sync.",
    "",
    "## YouTube (per video, ~7d delta)",
    "",
    "| Video | Title | Window (days) | Δ Views | Views/day | Avg view % | Avg duration | Δ Minutes watched | Class |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
    ...rows.map(
      (r) =>
        `| ${r.slug} | ${r.title.replace(/\|/g, "/")} | ${r.days} | ${r.deltaViews} | ${r.viewsPerDay} | ${
          r.avp != null ? r.avp.toFixed(1) : "-"
        } | ${fmtDuration(r.avgDur)} | ${r.deltaMinutes ?? "-"} | ${r.klass} |`
    ),
    "",
    `Channel median velocity (videos with >=3d window): ${medVel} views/day. HIT >= 2x median AND delta >=20 views, MISS <= 0.5x median.`,
    "",
    "## Other platforms (published jobs)",
    "",
    ...platformTotals.map((p) => `- ${p.platform}: ${p._count._all} posts`),
    "",
  ];

  const reportDir = path.join(process.cwd(), "data", "reports");
  await mkdir(reportDir, { recursive: true });
  const filePath = path.join(reportDir, `weekly-${dateKey}.md`);
  await writeFile(filePath, lines.join("\n"), "utf8");

  await prisma.appSetting.upsert({
    where: { key: "analytics.lastWeeklyReportDateKey" },
    create: { key: "analytics.lastWeeklyReportDateKey", value: dateKey },
    update: { value: dateKey },
  });

  return { filePath, dateKey, videos: rows.length };
}
