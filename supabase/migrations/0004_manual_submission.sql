-- Trichy Insight AI Engine: manual article submission (no CMS webhook)
--
-- Lets a submitter attach reference images alongside pasted article text.
-- media-engine uses these directly per slide (in slide order) instead of
-- generating a background image with DALL-E when one is provided.

ALTER TABLE content_jobs ADD COLUMN source_media_urls TEXT[];

INSERT INTO storage.buckets (id, name, public)
VALUES ('source-uploads', 'source-uploads', true)
ON CONFLICT (id) DO NOTHING;

-- The submission form (web/index.html) uploads with the anon key, so
-- storage.objects needs an explicit policy allowing that write.
CREATE POLICY "Allow anon uploads to source-uploads"
ON storage.objects FOR INSERT
TO anon
WITH CHECK (bucket_id = 'source-uploads');

CREATE POLICY "Allow public read of source-uploads"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'source-uploads');
