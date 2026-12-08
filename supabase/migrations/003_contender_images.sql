-- awardsodds.com v5.2 — Contender TMDB Media Columns
-- Stores optional TMDB ID, primary image path (2:3 poster or headshot), and 16:9 hero backdrop path.
-- Idempotent so `ao-update` / `pnpm db:migrate` safely applies on existing databases.

ALTER TABLE contenders
  ADD COLUMN IF NOT EXISTS tmdb_id INT,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS backdrop_url TEXT;
