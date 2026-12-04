-- Real public reference data: Nepal's health facilities and WHO indicators (see database/reference).
CREATE TABLE IF NOT EXISTS ref_health_facilities (
  id            SERIAL PRIMARY KEY,
  type          TEXT NOT NULL,
  district_old  TEXT NOT NULL,          -- district name as in the source (75 old districts)
  district_ids  INT[] NOT NULL,         -- matching current district(s), shared/areas.js
  vdc           TEXT NOT NULL,
  vdc_code      TEXT,
  latitude      DOUBLE PRECISION,
  longitude     DOUBLE PRECISION
);
CREATE INDEX IF NOT EXISTS ref_hf_districts ON ref_health_facilities USING GIN (district_ids);

CREATE TABLE IF NOT EXISTS ref_indicators (
  key      TEXT PRIMARY KEY,
  code     TEXT NOT NULL,
  name     TEXT NOT NULL,
  unit     TEXT,
  year     INT,
  value    DOUBLE PRECISION,
  display  TEXT,
  source   TEXT NOT NULL,
  url      TEXT
);
