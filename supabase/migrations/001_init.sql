-- awardsodds.com v5.2 PostgreSQL Schema
-- Supports multi-show boards, external market/sportsbook bot ingestion, and static JSON publishing.

-- 1. Award Shows (Powers `/` Splash Page & `/{show-slug}` Routing)
CREATE TABLE IF NOT EXISTS award_shows (
  id                SERIAL PRIMARY KEY,
  slug              TEXT UNIQUE NOT NULL,        -- 'critics-choice', 'oscars'
  name              TEXT NOT NULL,               -- '32nd Critics Choice Awards', '99th Oscars'
  short_name        TEXT NOT NULL,               -- 'Critics Choice', 'Oscars'
  subtitle          TEXT DEFAULT '',             -- 'film categories only'
  ceremony_date     DATE NOT NULL,               -- e.g. '2027-01-10', '2027-03-14'
  status            TEXT NOT NULL DEFAULT 'upcoming'
                    CHECK (status IN ('live', 'upcoming', 'archived')),
  sort_order        INT NOT NULL DEFAULT 100,
  stale_after_hours INT NOT NULL DEFAULT 30,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Categories (Film Categories Only, Scoped to an Award Show)
CREATE TABLE IF NOT EXISTS categories (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL,                   -- 'best-picture', 'best-actor', etc.
  name          TEXT NOT NULL,                   -- 'Best Picture'
  short_name    TEXT NOT NULL,                   -- 'Best Picture', 'Best Supp. Actor'
  subtitle      TEXT DEFAULT '',                 -- 'the big one'
  sort_order    INT NOT NULL DEFAULT 100,
  is_person_cat BOOLEAN NOT NULL DEFAULT FALSE,  -- true => inline SVG pixel portrait; false => title box
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (show_id, slug)
);

-- 3. Canonical Contenders (Scoped to a Category)
CREATE TABLE IF NOT EXISTS contenders (
  id            SERIAL PRIMARY KEY,
  category_id   INT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL,                   -- 'timothee-chalamet'
  name          TEXT NOT NULL,                   -- 'Timothée Chalamet'
  film_sub      TEXT DEFAULT '',                 -- 'Marty Supreme'
  has_pic       BOOLEAN NOT NULL DEFAULT FALSE,  -- drives inline SVG pixel portrait placeholder
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (category_id, slug)
);

-- 4. External Source -> Canonical Contender Mapping (Used by Future Bots & APIs)
CREATE TABLE IF NOT EXISTS external_mappings (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,                   -- 'polymarket' | 'kalshi' | 'bot_fanduel_on' | 'bot_draftkings_on'
  external_id   TEXT NOT NULL,                   -- token_id, ticker, or normalized 'cat::name'
  external_name TEXT NOT NULL,
  contender_id  INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (show_id, source, external_id)
);

-- 5. Unmapped Upstream Outcomes (Quarantine Queue for Future Bots)
CREATE TABLE IF NOT EXISTS unmapped_outcomes (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  external_name TEXT NOT NULL,
  category_hint TEXT,
  raw_odds      TEXT,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved      BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (show_id, source, external_id)
);

-- 6. Prediction Market Snapshots (Time-Series from Polymarket & Kalshi Public APIs)
CREATE TABLE IF NOT EXISTS market_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  contender_id  INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('polymarket', 'kalshi')),
  prob_pct      NUMERIC(5,2) NOT NULL CHECK (prob_pct >= 0 AND prob_pct <= 100),
  bid_pct       NUMERIC(5,2),
  ask_pct       NUMERIC(5,2),
  volume_usd    NUMERIC(14,2),
  captured_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_market_snap_lookup
  ON market_snapshots (contender_id, source, captured_at DESC);

-- 7. Sportsbook Quotes (Time-Series from Daily Ontario FanDuel / DraftKings Bots & Overrides)
CREATE TABLE IF NOT EXISTS sportsbook_quotes (
  id              BIGSERIAL PRIMARY KEY,
  contender_id    INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  book            TEXT NOT NULL,                 -- canonical BOOKS key ('FanDuel', 'DraftKings', etc.)
  odds_american   INT NOT NULL CHECK (odds_american <= -100 OR odds_american >= 100),
  implied_pct     NUMERIC(5,2) NOT NULL,
  extraction_mode TEXT NOT NULL DEFAULT 'bot'
                  CHECK (extraction_mode IN ('bot', 'xhr', 'manual')),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  captured_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_book_quotes_lookup
  ON sportsbook_quotes (contender_id, book, captured_at DESC);

-- 8. Show-Specific Catalyst Dates (Vertical Chart Markers)
CREATE TABLE IF NOT EXISTS catalysts (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  event_date    DATE NOT NULL,
  label         TEXT NOT NULL,                   -- 'Noms · Dec 12', 'BAFTA · Feb 22'
  short_label   TEXT NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE
);

-- 9. Ingestion Audit Log (Health & Stale Tracking)
CREATE TABLE IF NOT EXISTS ingest_runs (
  id            BIGSERIAL PRIMARY KEY,
  show_id       INT REFERENCES award_shows(id) ON DELETE SET NULL,
  source        TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('ok', 'partial', 'error')),
  rows_written  INT NOT NULL DEFAULT 0,
  unmapped_cnt  INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ
);
