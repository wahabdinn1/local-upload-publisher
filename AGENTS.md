<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project Overview

Local Social Publisher is a self-hosted short-form video publishing studio (`Next.js 16` + standalone Node.js worker + SQLite WAL via Prisma 7). It imports video kits from local Hubz project folders, schedules cross-platform uploads to **YouTube Shorts**, **Facebook Reels / Page Video**, **Instagram Reels**, and **TikTok** (assisted), and tracks cross-platform analytics.

## Commands

- Run web + worker together: `pnpm dev:all` (or `pnpm dev` and `pnpm worker:dev` separately)
- Prisma client & migrations: `pnpm db:generate`, `pnpm db:migrate-dev`
- Quality checks (run after edits): `pnpm lint`, `pnpm test`, `pnpm build`
- On Windows PowerShell, invoke `pnpm.cmd` if bare `pnpm` is blocked by execution policy.

## Architecture & Key Paths

- **Web dashboard:** `src/app/(dashboard)/` (pages: `/`, `/library`, `/compose`, `/queue`, `/calendar`, `/analytics`, `/analytics/[videoId]`, `/history`, `/accounts`, `/settings`)
- **API routes:** `src/app/api/` (auth, videos, hubz-import, jobs, queue sync/retry/progress, analytics sync, settings, Google & Meta OAuth)
- **Background worker:** `src/worker/main.ts` (dispatch loop, 5-min YouTube/FB status reconcile, 30-min analytics sync, 60-sec optional Auto-Import watcher, optional `cloudflared` Quick Tunnel on `127.0.0.1:3001`)
- **Hubz kit parser & scanner:** `src/features/hubz-importer/parser.ts` & `scanner.ts` (supports legacy `## 3.`/`## 5.` and newer `yt-package`/`## 4. Pinned Comment` + separate YT/IG/FB headings; `refreshImportedHubzMetadata` updates changed MP4s by SHA-256 + `ffprobe` while skipping active `PROCESSING` jobs)
- **Platform adapters:** `src/server/platforms/` (`youtube.ts`, `facebook.ts`, `instagram.ts`, `meta-common.ts`)
- **Analytics & automation:** `src/server/analytics/` (`metrics.ts`, `sync.ts`), `src/server/automation/` (`comments.ts`, `auto-import.ts`)

## Hard Constraints & Gotchas

- **Meta OAuth scopes:** Never add unconfigured permissions to default Meta login (`Invalid Scopes` error if not explicitly added under Meta App Dashboard -> Use Cases). Keep `instagram_manage_insights`, `pages_manage_engagement`, and `instagram_manage_comments` strictly opt-in checkboxes in `/accounts` with `auth_type=rerequest`.
- **Facebook Reels API:** Strict `3-90s` duration (auto-fallback to Page Video over 90s). Meta does not allow flipping an already `PLATFORM_SCHEDULED` Reel to `PUBLISHED` via API; users publish early in Meta Business Suite Planner and click **Sync status**.
- **Instagram delivery:** Full HD tunnel mode runs `prepareInstagramTunnelHdFile` (`1080x1920`, `libx264` High 4.2, `yuv420p`, `bt709` `tv`, CRF 19, `maxrate 6000k`, `-g 60`, AAC `128k` `48kHz`, `+faststart`, `-use_editlist 0`) and serves only HMAC-signed URLs on `127.0.0.1:3001`.
- **Prisma client hot-reload:** `src/lib/prisma.ts` guards `globalThis.prisma` against stale delegates after schema changes; restart `pnpm dev:all` after running migrations. If Prisma migrate hits SQLite WAL lock while dev/worker runs, stop `dev:all` before migrating.
- **UI & Design System:** Keep the Neobrutalism Yellow Light/Dark theme (`src/app/globals.css`), official `neobrutalism.dev` Recharts `ChartContainer` components, and `min-w-0` / `xl:` responsive breakpoints so half-screen viewports with the 256px sidebar stay overlap-free. Keep all UI copy, API errors, and README in English.
- **Security:** Never commit `.env*`, `/data/`, `/media/`, or `*.db*`. Never log OAuth tokens or expose port `3000` through the Cloudflare tunnel.

