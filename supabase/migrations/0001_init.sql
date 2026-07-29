-- Trichy Insight AI Engine: initial schema

-- 1. Job Queue & Processing Status
CREATE TYPE job_status AS ENUM ('pending', 'processing', 'qc_failed', 'completed', 'failed');

CREATE TABLE content_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id TEXT NOT NULL,
    headline TEXT NOT NULL,
    status job_status DEFAULT 'pending',
    story_payload JSONB, -- Contains LLM output (slides, prompts, script)
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Generated Assets Tracking
CREATE TABLE media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID REFERENCES content_jobs(id) ON DELETE CASCADE,
    carousel_urls TEXT[], -- Array of PNG/JPG URLs
    video_url TEXT,       -- Rendered MP4 URL
    audio_url TEXT,       -- Narration MP3 URL
    subtitle_srt TEXT,    -- SRT Subtitle payload
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Social Publishing Log
CREATE TABLE publishing_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID REFERENCES content_jobs(id) ON DELETE CASCADE,
    platform TEXT NOT NULL, -- 'instagram_reel', 'instagram_carousel', 'youtube_shorts', 'telegram'
    external_post_id TEXT,
    published_at TIMESTAMPTZ,
    status TEXT DEFAULT 'success',
    error_message TEXT
);

CREATE INDEX idx_content_jobs_status ON content_jobs(status);
CREATE INDEX idx_media_assets_job_id ON media_assets(job_id);
CREATE INDEX idx_publishing_logs_job_id ON publishing_logs(job_id);
