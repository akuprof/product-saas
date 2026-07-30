# Trichy Insight AI Engine

Autonomous, multi-channel media automation platform that transforms a pasted
Tamil news article into publish-ready social media assets — Instagram/Facebook
Carousels, vertical video Reels/Shorts with synced Tamil voiceovers, Telegram
posts, and website stories. Content is submitted directly (paste text, attach
optional reference images) via `web/index.html` — no CMS integration required.

## Core Capabilities

- **Automated Storyboarding** — converts long-form Tamil news articles into
  structured 8–10 slide carousels and spoken narration scripts using
  structured LLM outputs.
- **Tamil Voiceover & Sync** — generates natural spoken-Tamil voiceovers,
  builds time-coded subtitles (`.srt`), and syncs audio transitions to visual
  slides dynamically.
- **Headless Video Rendering** — programmatically generates vertical videos
  (1080×1920) with motion graphics, audio waveforms, pan/zoom effects, and
  Tamil typography overlays.
- **Automated Quality Control** — pre-publication verification of safe areas
  (IG/Shorts UI overlays), file durations, audio-visual sync, and text
  legibility before dispatch.
- **Omni-Channel Distribution** — publishes tailored media formats directly to
  Instagram, Facebook, YouTube Shorts, and Telegram.
- **Manual Submission Intake** — paste the article text and optionally attach
  a reference image per slide from a simple web form; no CMS webhook needed.
  A provided image skips AI image generation for that slide.

## Technology Stack

| Layer | Technology / Service | Role |
|---|---|---|
| Orchestration & Queue | Supabase Edge Functions + pg_net | Accepts direct article submissions, triggers pipeline jobs, manages background workers with retry logic |
| Database & Storage | PostgreSQL + Supabase Storage | Relational state management (jobs, assets, publish logs) and object storage for rendered files |
| Content Engine (LLM) | OpenAI API (gpt-4o / Structured JSON) | Extracts key story points, writes Tamil scripts, generates image prompts, formats carousel copy |
| Image Generation | OpenAI DALL·E 3 / Flux API | Creates background assets, editorial illustrations, hook visual imagery |
| Voiceover Engine (TTS) | ElevenLabs / OpenAI TTS API | Renders conversational Tamil narration with speech alignment timestamps |
| Video & Motion Engine | Remotion + FFmpeg | React-based programmatic video rendering (captions, wave shapes, animations) |
| Rendering Cloud | Remotion Lambda / AWS Lambda | Distributed serverless rendering for headless MP4 video creation |
| Publishing Integrations | Meta Graph API, YouTube Data API, Telegram Bot API | Direct API dispatch for Carousels/Reels, Facebook, YouTube Shorts, Telegram |
| Monitoring & CI/CD | GitHub Actions + Sentry | Scheduled cron tasks, continuous integration, error tracking |

## Architecture Pipeline

```
0. SUBMISSION INTAKE
   Pasted article + optional reference images (web/index.html) → content_jobs row

1. CONTENT ENGINE
   Article text → OpenAI LLM → Structured JSON (10 Slides + TTS script)

2. MEDIA ENGINE
   ├── Image Gen  → submitted reference image if provided, else DALL·E / Flux
   ├── Audio Gen  → ElevenLabs TTS (Tamil Narration)
   └── Subtitles  → Timestamp Parser (.srt alignment)

3. RENDERING ENGINE
   Remotion Lambda → Overlays Tamil typography + motion graphics
                    → Applies pan/zoom (Ken Burns) & waveform audio
                    → Outputs MP4 (Reel) & PNGs (Carousel)

4. QUALITY CHECK (GATEWAY)
   Assertions: safe-area bounds, sync duration delta < 0.2s, valid file sizes

5. PUBLISHING ENGINE
   Instagram API | Facebook API | YouTube API | Telegram Bot
```

## Database Schema

Defined in `supabase/migrations/`:

- `content_jobs` — job queue and processing status (`pending`, `processing`,
  `qc_failed`, `completed`, `failed`), the LLM's structured story payload,
  the QC gateway's `qc_report` (per-check pass/fail detail), and any
  `source_media_urls` attached at submission time.
- `media_assets` — generated carousel URLs, rendered video URL, narration
  audio URL, and subtitle payload per job.
- `publishing_logs` — per-platform publish outcome (`instagram_reel`,
  `instagram_carousel`, `youtube_shorts`, `telegram`) with external post ID
  and error tracking.

## Deployment Blueprint

1. **Branch setup** — development happens on feature branches off `main`.
2. **Environment secrets** — configure `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`,
   `META_ACCESS_TOKEN`, `YOUTUBE_CLIENT_SECRET`, and `REMOTION_AWS_KEY` inside
   Supabase Edge Secrets (see `.env.example`).
3. **Remotion setup** — from `remotion/`, run `npm install`, then
   `npm run lambda:deploy-function` and `npm run lambda:deploy-site` to
   publish the render function and composition bundle to AWS Lambda.
   Set `REMOTION_LAMBDA_FUNCTION_NAME` and `REMOTION_SERVE_URL` in Supabase
   Edge Secrets to the values those commands print.
4. **Submission intake** — open `web/index.html`, fill in the Supabase
   project URL + anon key (and `SUBMIT_TOKEN` if you set one), and paste
   articles directly. No CMS webhook is needed.
5. **Publishing credentials** — configure `IG_BUSINESS_ACCOUNT_ID`,
   `FACEBOOK_PAGE_ID`, YouTube OAuth (`YOUTUBE_CLIENT_ID` /
   `YOUTUBE_REFRESH_TOKEN`), and `TELEGRAM_CHAT_ID` so `publishing-engine`
   can dispatch to every channel.
6. **Monitoring** — set `SENTRY_DSN` so every edge function's error path
   reports to Sentry (falls back to `console.error` if unset). GitHub
   Actions (`.github/workflows/ci.yml`) lints and type-checks the edge
   functions and the Remotion composition on every push/PR.

## Project Layout

```
supabase/
  migrations/           -- SQL schema migrations
  functions/
    _shared/             -- Sentry error-reporting helper shared by all functions
    submit-article/      -- Edge Function: manual submission intake, enqueues a job (stage 0)
    content-engine/      -- Edge Function: LLM storyboard generation (stage 1)
    media-engine/        -- Edge Function: images, TTS narration, subtitles (stage 2)
    rendering-engine/    -- Edge Function: triggers + polls the Remotion Lambda render (stage 3)
    qc-gateway/          -- Edge Function: safe-area/sync/file-size assertions (stage 4)
    publishing-engine/   -- Edge Function: dispatches to IG/Facebook/YouTube/Telegram (stage 5)
remotion/                -- Remotion composition (TrichyInsightReel) deployed to Lambda
web/index.html           -- Manual submission form: paste article text, upload reference images
.github/workflows/ci.yml -- lint + type-check for edge functions and Remotion
.env.example             -- required environment/secret names
```
