-- Trichy Insight AI Engine: storage bucket for generated media assets
-- (slide images, narration audio, rendered video) produced by the
-- media and rendering engines.

INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;
