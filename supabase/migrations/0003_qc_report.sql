-- Trichy Insight AI Engine: quality-control gateway output

ALTER TABLE content_jobs ADD COLUMN qc_report JSONB;
