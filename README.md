# Local Social Publisher

Self-hosted local publishing studio for batch-importing short-form video kits, scheduling cross-platform uploads, and tracking performance across **YouTube Shorts**, **Facebook Reels / Page Video**, **Instagram Reels**, and **TikTok** (assisted workflow).

The web dashboard runs on `http://127.0.0.1:3000`, stores job state, metric snapshots, and AES-256-GCM encrypted OAuth tokens in local SQLite (WAL mode), and pairs with a standalone background worker that handles uploads, disconnect recovery, auto-comments, folder watching, status reconciliation, and an optional Cloudflare Quick Tunnel for Full HD Instagram Reels.

## Features

- **Project Kit Library (`/library`):** Scans one or more local project directories, imports MP4s, `.srt` subtitles, 9:16/16:9 covers, and `metadata.md` / `kit.json` in one click, and supports non-destructive **Sync all kits** / per-project **Refresh** (replaces changed MP4s by SHA-256 with `ffprobe` re-check while preserving job history and analytics, skipping videos mid-upload). Scales with filter tabs, search, collapsible imported list, and pagination.
- **Per-Platform Batch Composer (`/compose`):** Select multiple reels, drag-and-drop to order, set a staggered Asia/Jakarta (WIB) cadence, and customize separate titles, descriptions/captions, and tags per platform across four tabs (**YouTube Shorts**, **Facebook**, **Instagram**, **Options & credits**) in a single batch submit. Automatically skips channels where a video is already published.
- **Live Queue & Calendar (`/queue`, `/calendar`, `/history`):** Real-time upload throughput meter, **Retry all**, **Publish now** (including immediate publish for YouTube Studio scheduled videos), WIB **Reschedule**, 5-minute + 1-click remote status reconciliation, and actual-publish-date calendar sync.
- **Cross-Platform Analytics (`/analytics`, `/analytics/[videoId]`):** Syncs live metrics from YouTube Data API v3 and Meta Graph API v22 (`views`, `likes`, `comments`, `reach`, `saves`, `shares`) every 30 minutes or on demand. Includes Platform Comparison bar charts, Stacked Area Views Trend (`Daily | Weekly | Monthly`), side-by-side **Video comparison** (check 2 to 4 videos), sortable/searchable/paginated leaderboard, and a dedicated detail page per video with MP4 preview and per-platform breakdowns.
- **Automation (`/settings` & worker):**
  - **Auto-Comment:** Idempotent first-comment posting after a video goes live on YouTube, Facebook, and Instagram, with status badges (`Commented`, `Skipped`, `Failed`) in History and Video Detail.
  - **Auto-Import Folder Watcher:** Optional 60-second background scan that imports newly rendered MP4s (once stable for 15s) and refreshes edited metadata kits automatically.
  - **Instagram 1080p Full HD Tunnel:** Toggleable in `/settings`; runs an isolated HMAC-signed media server (`127.0.0.1:3001`) behind a local `cloudflared` Quick Tunnel with automatic 1080x1920 sweet-spot H.264/AAC normalization so Meta ingests crisp Full HD Reels without hitting `rupload` timeouts.

## Current Status

| Area | Scope | Status |
| --- | --- | --- |
| Core Studio | Password gate, SQLite WAL + Prisma 7, multi-folder Kit Importer + full kit refresh, per-platform Batch Composer, Queue controls, Calendar, History, Settings, compact Accounts table, Neobrutalism Yellow Light/Dark responsive UI | Live |
| YouTube Shorts | Google OAuth 2.0 (popup + CSRF/PKCE), 2 MiB chunked resumable upload with `Range` resume, anti-duplicate guard, native `publishAt` + Publish Now, custom thumbnails, `.srt` captions, first-comment, metrics sync | Live |
| Facebook Reels & Page Video | Meta OAuth (popup + CSRF + long-lived Page tokens), `video_reels` via `rupload` with TCP backpressure, automatic Page Video fallback (`> 90s`), native scheduling, first-comment, metrics sync | Live |
| Instagram Reels | Two live modes in `/settings`: Full HD 1080x1920 via auto-managed Cloudflare Quick Tunnel (`video_url` + custom 9:16 `cover_url` + H.264/bt709 normalization), or direct `rupload` fallback, first-comment, Graph v22 insights sync | Live |
| Analytics & Automation | Daily/Weekly/Monthly stacked trends, 2-4 video side-by-side comparison, `/analytics/[videoId]` detail view, 30-min metrics sync, 60-sec Auto-Import watcher | Live |
| TikTok | Assisted workflow (`ACTION_REQUIRED`, 1-click copy caption & pinned comment); direct Inbox Draft API (`video.upload`) deferred | Assisted |

## Tech Stack

- **Web App:** Next.js 16 (App Router, Turbopack, standalone output), React 19, TypeScript, Tailwind CSS v4
- **UI & Charts:** `neobrutalism.dev` Yellow registry (`@base-ui/react`, `lucide-react`, `next-themes`, `sonner`, `recharts`)
- **Database:** SQLite (WAL mode, `busy_timeout = 5000`) via Prisma ORM 7 + `@prisma/adapter-better-sqlite3`
- **Worker:** Node.js ESM worker (`src/worker/main.ts`) with `tsx watch` in development and `esbuild` (`dist/worker/main.mjs`) in production
- **Media & Tunnel:** `ffprobe` and `ffmpeg` (metadata inspection, YouTube thumbnail compression, Instagram H.264/AAC normalization) plus project-local `cloudflared` on isolated port `127.0.0.1:3001`

## Prerequisites

- Node.js 22+ and `pnpm`
- `ffmpeg` and `ffprobe` available in `PATH`
- Optional: Docker for containerized runs

## Local Development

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

## Docker Compose

The compose stack stores SQLite on a named volume (`app-data:/app/data`), mounts `./media`, and mounts your video project directories read-only.

```bash
# 1. Run database migrations once
docker compose --profile migrate run --rm migrate

# 2. Build and start web + worker
docker compose up --build -d
```

The portal binds strictly to `127.0.0.1:3000:3000`.

## Project Kit Format

Set `HUBZ_PROJECTS_ROOT` in `.env` to one or more comma-separated directories:

```dotenv
HUBZ_PROJECTS_ROOT=/path/to/video-projects,/path/to/more-projects
```

Inside each `<slug>/` folder, the importer reads:

- `out/<slug>.mp4` (or the first `.mp4` in `out/`)
- `out/<slug>.srt` (optional subtitle track)
- `publishing/thumbnail-9x16.png` and `publishing/thumbnail-16x9.png`
- `publishing/kit.json` (optional structured manifest) or `publishing/metadata.md` (supports Indonesian and English kits, including clean title candidates, separate YouTube Shorts, Instagram Reels, and Facebook Page/Reels captions, YouTube Studio tags, CC BY 3.0 audio attribution, and pinned comment)

Importing copies assets into `./media/` and deduplicates by project slug and SHA-256 hash. Renaming or moving source folders later does not break already-imported videos or queued jobs.

## YouTube OAuth Setup

The Google Cloud account that owns the OAuth client does not need to match the YouTube channel account; you pick the target channel during sign-in.

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3** under **APIs & Services -> Library**.
2. Open **Google Auth Platform** (or **OAuth consent screen**):
   - Set **Audience** to **External**.
   - Under **Data Access**, add scopes:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
     - `https://www.googleapis.com/auth/youtube.force-ssl` (optional, required for `.srt` captions and Auto-Comment)
   - For personal testing, keep **Publishing status** in **Testing** and add your target YouTube email under **Test users** (refresh tokens expire every 7 days in Testing mode; click **Reconnect** in `/accounts` when prompted). Switch to **In Production** once branding fields are filled to avoid 7-day expiry.
3. Under **Clients**, create a **Web application** OAuth client ID with Authorized Redirect URI:

```text
http://localhost:3000/api/oauth/google/callback
```

4. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `.env`, restart `pnpm dev:all`, open `/accounts`, and click **Connect YouTube**.

Notes:
- Custom thumbnails (`thumbnails.set`) require a phone-verified YouTube channel. If unverified, thumbnail upload logs a non-fatal warning and keeps the video intact.
- Clicking **Sync status** in `/queue` or `/calendar` (and the worker's 5-minute reconcile loop) detects videos published early in YouTube Studio.

## Meta OAuth Setup (Facebook + Instagram)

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

## Instagram 1080p Full HD Tunnel

Meta's direct binary upload endpoint (`rupload.facebook.com/ig-api-upload`) enforces a ~30-second per-request edge timeout, which can drop larger 1080p uploads on slower home uplinks.

Switch between two delivery modes live in `/settings`:

- **Full HD 1080x1920 mode (recommended):** Enable **Instagram Full HD Tunnel**. The worker starts an isolated HMAC-signed media server on `127.0.0.1:3001` (`HEAD`, `GET`, and `206 Range`) behind a local `cloudflared` Quick Tunnel, runs a sweet-spot H.264/AAC normalization pass (`1080x1920`, `yuv420p`, `bt709` `tv`, CRF 19, `maxrate 6000k`, `-g 60`, AAC `128k` `48kHz`, `+faststart`) when the source MP4 has non-standard color range or excessive bitrate, and passes signed `video_url` + 9:16 `cover_url` to Meta.
- **Direct `rupload` mode (tunnel off):** Runs without a public URL by normalizing the clip (`<= 4.2 MB`, `yuv420p`, `-g 60`, `+faststart`) to finish within Meta's 30-second transfer window.

## Platform Validation Rules

| Platform | Duration | Scheduling Mode | Key Constraints |
| --- | --- | --- | --- |
| YouTube Shorts | Up to 180s | Native `publishAt` (worker uploads when `READY`) | Title max 100 chars, description max 5,000 chars, tags max 500 chars, category configurable in `/settings`, default 100 inserts/day |
| Facebook Reels | 3s to 90s (strict) | Native `scheduled_publish_time` (10m to 29d) | Videos over 90s fall back to Page Video (`/{page-id}/videos`, 10m to 180d native schedule), 30 Reels/24h |
| Instagram Reels | 3s to 15m | Local worker trigger at scheduled WIB time | Caption max 2,200 chars (no separate API title field), Full HD tunnel or direct `rupload`, 100 posts/24h |
| TikTok | Creator-defined | Assisted workflow (`ACTION_REQUIRED`) | 1-click copy caption and pinned comment for TikTok Web Scheduler |

## Scripts

```bash
pnpm dev:all        # Run Next.js dev server + background worker in one terminal
pnpm dev            # Next.js dev server on http://localhost:3000
pnpm worker:dev     # Background worker with tsx watch
pnpm db:generate    # Regenerate Prisma client
pnpm db:migrate-dev # Apply SQLite migrations in development
pnpm lint           # ESLint check
pnpm test           # 50 unit tests (analytics, automation, composer, parser, platforms, tunnel)
pnpm build          # Production Next.js standalone build
pnpm worker:build   # Bundle worker to dist/worker/main.mjs via esbuild
```

## Security Model

- Web UI binds to `127.0.0.1` and requires an HMAC-signed `HttpOnly` session cookie.
- OAuth tokens are encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY_BASE64`) and never exposed to client components or logs.
- OAuth flows enforce HMAC-signed CSRF `state` cookies (plus PKCE `S256` on Google) and origin-checked `postMessage` for popup completion.
- Cloudflare Quick Tunnel exposes only the isolated media port (`127.0.0.1:3001`), where every URL requires a valid expiring HMAC signature (`403` otherwise); the dashboard on port `3000` is never exposed.
- `.env*`, `/data/`, `/media/`, and `*.db*` are excluded via `.gitignore` so credentials, encrypted tokens, and local video files stay out of Git history.
