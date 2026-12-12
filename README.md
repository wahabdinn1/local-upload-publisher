<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Hubz Publisher — self-hosted publishing studio for YouTube, Facebook, Instagram, and TikTok">
</p>

# Local Social Publisher

Self-hosted local publishing studio for batch-importing short-form and long-form video kits, scheduling cross-platform uploads, and tracking performance across **YouTube (Shorts & Standard Video)**, **Facebook Reels / Page Video**, **Instagram Reels**, and **TikTok** (Direct Post, Inbox Drafts, or Assisted workflow).

The web dashboard runs on `http://127.0.0.1:3000`, stores job state, metric snapshots, and AES-256-GCM encrypted OAuth tokens in local SQLite (WAL mode with `PRAGMA foreign_keys = ON`), and pairs with a standalone background worker that handles uploads, disconnect recovery, auto-comments, folder watching, status reconciliation, and an optional Cloudflare Quick Tunnel for Full HD Instagram Reels.

<p align="center"><img src="./assets/readme/screen-overview.jpg" width="100%" alt="Hubz Publisher overview dashboard with publishing KPIs, recent dispatches, and per-channel status"></p>

<p align="center"><img src="./assets/readme/screen-library.jpg" width="100%" alt="Video library grid with cover art, durations, and season tags for imported kits"></p>

<p align="center"><img src="./assets/readme/screen-analytics.jpg" width="100%" alt="Analytics dashboard with total views, likes, comments, engagement rate, and platform share"></p>

## Quick start

### Prerequisites

- Node.js 22+ (pinned to `24` in `.node-version` for `fnm` / version managers) and `pnpm`
- `ffmpeg` and `ffprobe` available in `PATH`
- Optional: Docker for containerized runs

### Run locally

1. Install dependencies (including the project-local `cloudflared` binary):

```bash
pnpm install
```

2. Create `.env` from `.env.example` and generate two 32-byte base64 keys for `TOKEN_ENCRYPTION_KEY_BASE64` and `MEDIA_SIGNING_SECRET`:

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Set `APP_ACCESS_PASSWORD` in `.env` to your chosen local dashboard password and point `HUBZ_PROJECTS_ROOT` to your local video project folder(s).

3. Generate the Prisma client and apply migrations:

```bash
pnpm db:generate
pnpm db:migrate-dev
```

4. Start both the web app and background worker in one terminal:

```bash
pnpm dev:all
```

Or run them in separate terminals:

```bash
# Terminal 1: Web UI
pnpm dev

# Terminal 2: Background worker (auto-reloads on code edits)
pnpm worker:dev
```

5. Open `http://localhost:3000` and sign in with `APP_ACCESS_PASSWORD`.

### Docker Compose

The compose stack stores SQLite on a named volume (`app-data:/app/data`), mounts `./media`, and mounts your video project directories read-only.

```bash
# 1. Run database migrations once
docker compose --profile migrate run --rm migrate

# 2. Build and start web + worker
docker compose up --build -d
```

The portal binds strictly to `127.0.0.1:3000:3000`.

## How it works

<p align="center"><img src="./assets/readme/workflow.svg" width="100%" alt="System map: the local dashboard and background worker connect to the YouTube, Meta, and TikTok APIs, with encrypted OAuth tokens and metric snapshots stored in local SQLite"></p>

- **Import** — project kits are scanned from your local folders and referenced zero-copy (playback and uploads read the source MP4 in place); unchanged kits are skipped by size + mtime on re-sync.
- **Compose** — one transactional batch assigns per-platform titles, captions, tags, thumbnails, and WIB schedules across YouTube, Facebook, Instagram, and TikTok.
- **Publish & reconcile** — the worker uploads through official APIs, then reconciles remote state every 5 minutes: early publishes flip to Published, and schedule edits made in YouTube Studio or Meta Business Suite are pulled back into the queue. Facebook schedules can also be moved from the queue via the Graph API; YouTube times are changed in Studio.
- **Track** — light metrics (views, likes, comments, reach, saves, shares) sync every 30 minutes; a weekly Sunday job adds YouTube retention (average view duration/percentage, minutes watched) and writes a classified report to `data/reports/weekly-<date>.md`.

## Features

- **Project Kit Library (`/library`) & Header Controls:** Scans flat (`projects/<slug>`) and nested season folders (`projects/season-1/<slug>`, `projects/season-2/<slug>`, …) under `HUBZ_PROJECTS_ROOT`. Imports Hubz MP4s in **zero-copy mode** (`storagePath = hubz/<slug>`: playback and worker uploads read directly from the source project folder while thumbnails and `.srt` stay cached in `./media/`), includes 1-click **Free duplicate MP4s** to migrate legacy copies, fast-path **Sync all kits** (`size + mtime` skip for unchanged projects, zero disk re-parsing for already-imported kits), per-project **Refresh**, Format (`Short-form` / `Long-form`) & Season filters, `16:9` / `9:16` thumbnail fallbacks, search, and pagination. The global header includes a 1-click **Sync projects** action (imports new folders and refreshes changed kits from any page) plus a live **Notification Bell** for unimported projects (with 1-click Import), failed/action-required jobs (with 1-click Retry all), kit drift (`Needs sync`), accounts needing reconnect, and standby worker alerts. The collapsed icon sidebar keeps queue counts, empty-library warnings, and account-reconnect warnings visible as corner badges with status tooltips.
- **Per-Platform Batch Composer (`/compose`):** Select multiple videos (with Format & Season filters and search), drag-and-drop to order, set a staggered Asia/Jakarta (WIB) cadence, and customize separate titles, descriptions/captions, tags, 3-Bet thumbnail selection (`Bet A / B / C` paired with title variants for YouTube and Facebook Page Video), optional YouTube Playlist ID/URL, and Facebook Story teaser offset across five tabs (**YouTube**, **Facebook**, **Instagram**, **TikTok**, **Options & credits**) in a single transactional batch submit. Automatically skips already-published channels, unchecks Instagram & TikTok when only long-form videos (`> 180s`) are selected, and auto-skips them in mixed batches so short-form and long-form videos can be queued together.
- **Live Queue, Calendar & History (`/queue`, `/calendar`, `/history`):** Real-time upload throughput meter, inline **Edit** dialog (title, caption, pinned comment, WIB schedule) for queued/failed jobs, live remote metadata editing (`Edit live` / `Sync changes`) for published and platform-scheduled YouTube & Facebook videos (with `metadata.md` title variant picker, variant-aware drift detection, 3-Bet thumbnail re-upload, and preservation of YouTube Studio tags/category/language and attribution), **Retry all**, **Publish now** (including immediate publish for YouTube Studio scheduled videos), WIB **Reschedule**, 5-minute + 1-click remote status reconciliation (remote schedule edits are pulled back into the queue within minutes; YouTube times are changed in Studio, Facebook times can be moved from the queue via the Graph API), and actual-publish-date calendar sync. `/history` includes per-platform tabs, status and kit-drift filters (`Needs sync`), Before/After kit diff previews, per-job Revision History changelogs, and Bulk Sync/Retry/Delete with background execution and a live progress banner.
- **Cross-Platform Analytics (`/analytics`, `/analytics/compare`, `/analytics/[videoId]`):** Syncs live metrics from YouTube Data API v3, Meta Graph API v22, and TikTok Display API v2 (`views`, `likes`, `comments`, `reach`, `saves`, `shares`) every 30 minutes or on demand; a weekly Sunday job additionally fetches YouTube retention metrics (average view duration/percentage, estimated minutes watched) via the YouTube Analytics API (`yt-analytics.readonly` scope; per-video queries must use `filters=video==...`) and writes a classified weekly report to `data/reports/weekly-<date>.md`. Impressions/CTR are not exposed by the Analytics API reports endpoint, so CTR still comes from YouTube Studio. Includes KPI sparklines, 2/3 **Views trend** (`Daily | Weekly | Monthly`) + 1/3 **Platform share** donut hero, a dedicated **Video comparison** page (`/analytics/compare`, 2 to 4 videos), sortable/searchable/paginated leaderboard, and a per-video detail page with zero-copy MP4 preview.
- **Automation (`/settings` & worker):**
  - **Auto-Comment:** Idempotent first-comment posting after a video goes live on YouTube, Facebook, and Instagram, with status badges (`Commented`, `Skipped`, `Failed`) in History and Video Detail.
  - **Auto Facebook Story Teaser:** Optional 30s vertical `9:16` teaser posted to Facebook Story 5 minutes after a Facebook Reel/Page Video goes live (supports start-offset skip and automatic `1080x1920` blurred-background framing for `16:9` landscape videos).
  - **Auto-Import Folder Watcher:** Optional 60-second background scan that imports newly rendered MP4s (once stable for 15s) and refreshes edited metadata kits automatically.
  - **Instagram 1080p Full HD Tunnel:** Toggleable in `/settings`; runs an isolated HMAC-signed media server (`127.0.0.1:3001`) behind a local `cloudflared` Quick Tunnel (with `/health` liveness probing, automatic tunnel restart, 5m to 15m backoff on Cloudflare `429` rate limits, and automatic fallback to direct `rupload.facebook.com` on `2207077` pull failures).

## Current status

| Area | Scope | Status |
| --- | --- | --- |
| Core Studio | Password gate, SQLite WAL + `foreign_keys = ON` via Prisma 7, nested-season & zero-copy Kit Importer + fast-path sync, global header Sync projects & actionable Notification Bell, Season filters, per-platform Batch Composer, Queue controls, Calendar, History (platform tabs, kit drift diff, revision changelog, bulk sync/retry/delete), Settings, compact Accounts table, Neobrutalism Yellow Light/Dark responsive UI | Live |
| YouTube (Shorts & Video) | Google OAuth 2.0 (popup + CSRF/PKCE), 2 MiB chunked resumable upload with `Range` resume, anti-duplicate guard, automatic `/watch?v=` vs `/shorts/` URLs, native `publishAt` + Publish Now, live remote metadata & thumbnail updates, custom thumbnails, `.srt` captions, optional playlist assignment, first-comment, metrics sync | Live |
| Facebook Reels & Page Video | Meta OAuth (popup + CSRF + long-lived Page tokens), `video_reels` via `rupload` with TCP backpressure, automatic Page Video fallback (`> 90s`) with resumable chunked uploads & custom thumbnail (`thumb`), native scheduling, live remote metadata updates, optional 30s Auto FB Story teaser (`9:16` blur-bg for landscape), first-comment, metrics sync | Live |
| Instagram Reels | Short-form (`<= 180s`, denied for long-form); two live modes in `/settings`: Full HD 1080x1920 via auto-managed Cloudflare Quick Tunnel (`video_url` + custom 9:16 `cover_url` + H.264/bt709 normalization) with automatic `2207077` fallback to direct `rupload`, first-comment, Graph v22 insights sync | Live |
| TikTok | Short-form (`<= 180s`, denied for long-form); TikTok Login Kit OAuth 2.0 (popup + CSRF + hex S256 PKCE), chunked `FILE_UPLOAD` for **Direct Post** (`video.publish`) and **Inbox Drafts** (`video.upload`), Display API v2 metrics sync (`video.list`), plus Assisted workflow fallback when disconnected | Live |
| Analytics & Automation | KPI sparklines, Daily/Weekly/Monthly stacked trends, Platform share donut, `/analytics/compare` side-by-side view, `/analytics/[videoId]` detail view, 30-min light metrics sync + weekly Sunday extended Analytics sync & report, 60-sec Auto-Import watcher | Live |

## Tech stack

- **Web App:** Next.js 16 (App Router, Turbopack, standalone output), React 19, TypeScript, Tailwind CSS v4
- **UI & Charts:** `neobrutalism.dev` Yellow registry (`@base-ui/react`, `lucide-react`, `next-themes`, `sonner`, `recharts`, pure SVG KPI sparklines)
- **Database:** SQLite (WAL mode, `timeout = 5000`, `PRAGMA foreign_keys = ON` per connection) via Prisma ORM 7 + `@prisma/adapter-better-sqlite3`
- **Worker:** Node.js ESM worker (`src/worker/main.ts`) with `tsx watch` in development and `esbuild` (`dist/worker/main.mjs`) in production, with bounded HTTP timeouts across all external API calls
- **Media & Tunnel:** `ffprobe` and `ffmpeg` (metadata inspection, YouTube thumbnail compression, Instagram H.264/AAC normalization) plus project-local `cloudflared` on isolated port `127.0.0.1:3001`

## Platform setup

### YouTube OAuth Setup

The Google Cloud account that owns the OAuth client does not need to match the YouTube channel account; you pick the target channel during sign-in.

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3** under **APIs & Services -> Library**.
2. Open **Google Auth Platform** (or **OAuth consent screen**):
   - Set **Audience** to **External**.
   - Under **Data Access**, add scopes:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
     - `https://www.googleapis.com/auth/yt-analytics.readonly` (weekly retention metrics: average view duration/percentage, estimated minutes watched)
     - `https://www.googleapis.com/auth/youtube.force-ssl` (optional, required for `.srt` captions and Auto-Comment; restricted scope — do not add it to the consent-screen Data Access list if you plan to submit for branding verification)
   - For personal testing, keep **Publishing status** in **Testing** and add your target YouTube email under **Test users** (refresh tokens expire every 7 days in Testing mode; click **Reconnect** in `/accounts` when prompted). Switch to **In Production** once branding fields are filled to avoid 7-day expiry. Branding is verified (Dec 2026) for Hubz Publisher: app name `Hubz Publisher`, logo `public/hubz-publisher-logo-512.png`, homepage `https://wahabdinn.my.id/works/hubz-publisher`, privacy `https://wahabdinn.my.id/privacy`, terms `https://wahabdinn.my.id/terms`, authorized domain `wahabdinn.my.id`.
3. Under **Clients**, create a **Web application** OAuth client ID with Authorized Redirect URI:

```text
http://localhost:3000/api/oauth/google/callback
```

4. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `.env`, restart `pnpm dev:all`, open `/accounts`, and click **Connect YouTube**.

Notes:
- Custom thumbnails (`thumbnails.set`) require a phone-verified YouTube channel. If unverified, thumbnail upload logs a non-fatal warning and keeps the video intact.
- Clicking **Sync status** in `/queue` or `/calendar` (and the worker's 5-minute reconcile loop) detects videos published early in YouTube Studio.

### Meta OAuth Setup

One Facebook Login flow connects both your Facebook Pages and any linked Instagram Professional accounts (Creator or Business).

1. In [Meta for Developers](https://developers.facebook.com/apps/), click **Create App**.
2. Under **Add use cases**, filter by **Content management** and select:
   - **Manage everything on your Page**
   - **Manage messaging & content on Instagram**
3. Open **Use cases -> Customize** and explicitly click **Add** on each permission you plan to use (requesting an un-added permission triggers `Invalid Scopes` during login):
   - Core publishing (required): `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`, `instagram_basic`, `instagram_content_publish`
   - Optional Instagram Analytics views/reach/saves: `instagram_manage_insights`
   - Optional Auto-Comment on FB/IG: `pages_manage_engagement`, `instagram_manage_comments`
4. In Development Mode, Meta allows `http://localhost:3000/api/oauth/meta/callback` automatically. List it under **Facebook Login for Business -> Settings -> Valid OAuth Redirect URIs** if you later switch to Live mode.
5. Link your Instagram Professional account to your Facebook Page (`Page Settings -> Linked Accounts -> Instagram`) and confirm your user holds `CREATE_CONTENT` / `MANAGE` tasks on the Page.
6. Copy **App ID** and **App Secret** into `.env`:

```dotenv
META_APP_ID=your-app-id
META_APP_SECRET=your-app-secret
META_GRAPH_API_VERSION=v22.0
META_REDIRECT_URI=http://localhost:3000/api/oauth/meta/callback
```

7. Restart `pnpm dev:all`, open `/accounts`, toggle the optional scope checkboxes you added in Step 3, and click **Connect Facebook & Instagram**.

### TikTok OAuth Setup

1. In the [TikTok for Developers](https://developers.tiktok.com/) portal, create an app and enable **Login Kit**, **Content Posting API**, and (optionally) **Display API**.
2. Add the redirect URI:

```text
http://localhost:3000/api/oauth/tiktok/callback
```

3. Request the scopes you need (`user.info.basic`, `video.upload` for Inbox Drafts, `video.publish` for Direct Post, `video.list` for Analytics). Note that unaudited sandbox apps restrict Direct Post visibility to `SELF_ONLY` (Private) until approved.
4. Copy **Client Key** and **Client Secret** into `.env`:

```dotenv
TIKTOK_CLIENT_KEY=your-client-key
TIKTOK_CLIENT_SECRET=your-client-secret
TIKTOK_REDIRECT_URI=http://localhost:3000/api/oauth/tiktok/callback
```

5. Restart `pnpm dev:all`, open `/accounts`, and click **Connect TikTok**. If no TikTok account is connected, TikTok jobs fall back cleanly to Assisted Mode (`ACTION_REQUIRED`).

## Project kit format

Set `HUBZ_PROJECTS_ROOT` in `.env` to one or more comma-separated directories:

```dotenv
HUBZ_PROJECTS_ROOT=/path/to/video-projects,/path/to/more-projects
```

Inside each `<slug>/` folder (either directly under a root `projects/<slug>/` or grouped one level deep by season like `projects/season-1/<slug>/` and `projects/season-2/<slug>/`), the importer reads:

- `out/<slug>.mp4` (or the first `.mp4` in `out/`)
- `out/<slug>.srt` (optional subtitle track)
- `publishing/thumbnail-9x16.png`, `publishing/thumbnail-16x9.png`, and optional 3-Bet variants (`thumbnail-bet-b.png`, `thumbnail-bet-c.png`, or custom entries in `kit.json` `thumbnailVariants`)
- `publishing/kit.json` (optional structured manifest, including optional `thumbnailVariants` paired with `titleVariants`) or `publishing/metadata.md` (supports Indonesian and English kits, including clean title candidates, separate YouTube Shorts, Instagram Reels, Facebook Page/Reels, and TikTok captions, YouTube Studio tags, CC BY 3.0 audio attribution, and pinned comment)

Hubz project imports use **zero-copy MP4 references** (`storagePath = hubz/<slug>`): playback (`/api/media/stream`) and worker uploads read directly from the source project folder (resolved dynamically across flat or season directories), while lightweight thumbnails and `.srt` files are copied into `./media/`. Deleting a zero-copy video in `/library` removes only the database record and cached thumbnails/subtitles, never the source MP4. Manual MP4 uploads still store files in `./media/videos/`.

## Instagram 1080p Full HD Tunnel

Meta's direct binary upload endpoint (`rupload.facebook.com/ig-api-upload`) enforces a ~30-second per-request edge timeout, which can drop larger 1080p uploads on slower home uplinks.

Switch between two delivery modes live in `/settings`:

- **Full HD 1080x1920 mode (recommended):** Enable **Instagram Full HD Tunnel** (or configure a permanent `https://` Named Tunnel in **Public Media Base URL**). The worker starts an isolated HMAC-signed media server on `127.0.0.1:3001` (`HEAD`, `GET`, and `206 Range`) behind a local `cloudflared` Quick Tunnel, checks `/health` liveness and automatically restarts dead tunnels (with 5m to 15m backoff on Cloudflare `429` rate limits), runs a sweet-spot H.264/AAC normalization pass (`1080x1920`, `yuv420p`, `bt709` `tv`, CRF 19, `maxrate 6000k`, `-g 60`, AAC `128k` `48kHz`, `+faststart`) when needed, and passes signed `video_url` + 9:16 `cover_url` to Meta. If a public pull fails (e.g. `2207077`), the adapter falls back automatically to direct `rupload` in the same attempt.
- **Direct `rupload` mode (tunnel off):** Runs without a public URL by normalizing the clip (`<= 4.2 MB`, `yuv420p`, `-g 60`, `+faststart`) to finish within Meta's 30-second transfer window.

## Platform validation rules

| Platform | Duration | Scheduling Mode | Key Constraints |
| --- | --- | --- | --- |
| YouTube | Shorts up to 180s; > 180s or landscape uploads as standard Video (`/watch?v=`) | Native `publishAt` (worker uploads when `READY`) | Title max 100 chars, description max 5,000 chars, tags max 500 chars, optional playlist assignment (requires `youtube.force-ssl`), category configurable in `/settings`, default 100 inserts/day |
| Facebook | Reels: 3s to 90s; > 90s auto-switches to Page Video (`/{page-id}/videos`) | Native `scheduled_publish_time` (Reels 10m to 29d; Page Video 10m to 180d) | Resumable chunked uploads + custom thumbnail on Page Video, optional 30s Auto FB Story teaser (`9:16` blur-bg for landscape), 30 Reels/24h |
| Instagram Reels | 3s to 180s (denied for long-form > 180s) | Local worker trigger at scheduled WIB time | Auto-skipped for long-form in `/compose`, caption max 2,200 chars, Full HD tunnel or direct `rupload`, 100 posts/24h |
| TikTok | 3s to 180s (denied for long-form > 180s) | Local worker trigger (`DIRECT_POST` / `INBOX_DRAFT`) or Assisted fallback | Auto-skipped for long-form in `/compose`, caption max 2,200 chars, single-chunk (`<= 64 MiB`) or 10 MiB chunked `FILE_UPLOAD`, sandbox apps default to `SELF_ONLY` |

## Scripts

```bash
pnpm dev:all        # Run Next.js dev server + background worker in one terminal
pnpm dev            # Next.js dev server on http://localhost:3000
pnpm worker:dev     # Background worker with tsx watch
pnpm db:generate    # Regenerate Prisma client
pnpm db:migrate-dev # Apply SQLite migrations in development
pnpm lint           # ESLint check
pnpm test           # 109 unit tests (analytics, automation, composer, history, notifications, parser, platforms, tunnel, hardening, weekly report classification)
pnpm build          # Production Next.js standalone build
pnpm worker:build   # Bundle worker to dist/worker/main.mjs via esbuild
```

## Security model

- Web UI binds to `127.0.0.1` and requires an HMAC-signed `HttpOnly` session cookie (with matching `secure` attributes on login and logout).
- OAuth tokens are encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY_BASE64`) and never exposed to client components or logs.
- OAuth flows enforce HMAC-signed CSRF `state` cookies (plus PKCE `S256` on Google and TikTok) and origin-checked `postMessage` for popup completion.
- `publicMediaBaseUrl` in `/settings` only accepts empty or public `https://` URLs (blocks `http://`, embedded credentials, `localhost`, and private/link-local IP ranges).
- Zero-copy media streaming (`hubz/<slug>`) validates slugs strictly against `[a-zA-Z0-9._-]+` and resolves only inside configured `HUBZ_PROJECTS_ROOT` directories.
- Cloudflare Quick Tunnel exposes only the isolated media port (`127.0.0.1:3001`), where every URL requires a valid expiring HMAC signature bound to asset `kind` (`403` otherwise); the dashboard on port `3000` is never exposed.
- `.env*`, `/data/`, `/media/`, and `*.db*` are excluded via `.gitignore` so credentials, encrypted tokens, and local video files stay out of Git history.
