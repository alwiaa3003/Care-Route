-- Up Migration

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE evidence_level AS ENUM ('unknown', 'expected', 'reported', 'verified');
CREATE TYPE ownership_type AS ENUM ('public', 'private', 'charitable', 'unknown');
CREATE TYPE facility_level AS ENUM ('primary', 'secondary', 'tertiary', 'diagnostic', 'other');
CREATE TYPE travel_mode AS ENUM ('motorised', 'walking');
CREATE TYPE access_class AS ENUM ('good', 'limited', 'poor', 'no_data');
CREATE TYPE evidence_scope AS ENUM ('confirmed', 'including_expected');
CREATE TYPE medicine_system AS ENUM ('allopathic', 'ayush', 'unknown');

-- Provenance ----------------------------------------------------------------

CREATE TABLE data_sources (
  id            smallserial PRIMARY KEY,
  code          text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]+$'),
  name          text NOT NULL,
  publisher     text NOT NULL,
  url           text NOT NULL DEFAULT '',
  licence       text NOT NULL,
  licence_url   text,
  attribution   text NOT NULL,
  notes         text NOT NULL DEFAULT '',
  retrieved_at  timestamptz,
  source_version text
);

CREATE TABLE pipeline_runs (
  id             bigserial PRIMARY KEY,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  code_version   text,
  parameters     jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary        jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Geography -----------------------------------------------------------------

CREATE TABLE states (
  id        smallserial PRIMARY KEY,
  lgd_code  integer UNIQUE,
  name      text NOT NULL UNIQUE,
  area_km2  double precision CHECK (area_km2 > 0),
  geom      geometry(MultiPolygon, 4326) NOT NULL
);
CREATE INDEX states_geom_gix ON states USING gist (geom);

CREATE TABLE districts (
  id        serial PRIMARY KEY,
  state_id  smallint NOT NULL REFERENCES states (id),
  lgd_code  integer UNIQUE,
  name      text NOT NULL,
  area_km2  double precision CHECK (area_km2 > 0),
  geom      geometry(MultiPolygon, 4326) NOT NULL,
  UNIQUE (state_id, name)
);
CREATE INDEX districts_geom_gix ON districts USING gist (geom);
CREATE INDEX districts_state_idx ON districts (state_id);

-- Reference vocabularies (seeded from packages/shared/src/taxonomy.json) ------

CREATE TABLE facility_categories (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]+$'),
  label       text NOT NULL,
  level       facility_level NOT NULL,
  is_public   boolean,
  description text NOT NULL DEFAULT '',
  sort_order  smallint NOT NULL DEFAULT 0
);

CREATE TABLE services (
  code         text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]+$'),
  label        text NOT NULL,
  description  text NOT NULL DEFAULT '',
  demand_group text NOT NULL,
  sort_order   smallint NOT NULL DEFAULT 0
);

-- Facilities ----------------------------------------------------------------

CREATE TABLE facilities (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL CHECK (length(btrim(name)) > 0),
  name_normalised    text NOT NULL,
  category_code      text NOT NULL REFERENCES facility_categories (code),
  ownership          ownership_type NOT NULL DEFAULT 'unknown',
  system_of_medicine medicine_system NOT NULL DEFAULT 'unknown',
  eligibility_note   text,
  address            text,
  locality           text,
  pincode            text CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  phone              text,
  email              text,
  website            text,
  opening_hours      text,
  state_id           smallint REFERENCES states (id),
  district_id        integer REFERENCES districts (id),
  geom               geometry(Point, 4326) NOT NULL,
  coord_precision_m  integer CHECK (coord_precision_m >= 0),
  quality_flags      text[] NOT NULL DEFAULT '{}',
  completeness       real NOT NULL CHECK (completeness BETWEEN 0 AND 1),
  primary_source_id  smallint NOT NULL REFERENCES data_sources (id),
  source_updated_at  timestamptz,
  loaded_at          timestamptz NOT NULL DEFAULT now(),
  pipeline_run_id    bigint REFERENCES pipeline_runs (id),
  CHECK (ST_IsValid(geom) AND ST_Y(geom) BETWEEN -90 AND 90 AND ST_X(geom) BETWEEN -180 AND 180)
);
CREATE INDEX facilities_geom_gix ON facilities USING gist (geom);
CREATE INDEX facilities_geog_gix ON facilities USING gist ((geom::geography));
CREATE INDEX facilities_name_trgm ON facilities USING gin (name_normalised gin_trgm_ops);
CREATE INDEX facilities_category_idx ON facilities (category_code);
CREATE INDEX facilities_district_idx ON facilities (district_id);
CREATE INDEX facilities_state_idx ON facilities (state_id);

CREATE TABLE facility_source_records (
  id                bigserial PRIMARY KEY,
  facility_id       uuid NOT NULL REFERENCES facilities (id) ON DELETE CASCADE,
  source_id         smallint NOT NULL REFERENCES data_sources (id),
  source_record_id  text NOT NULL,
  raw               jsonb NOT NULL,
  source_updated_at timestamptz,
  match_method      text NOT NULL CHECK (match_method IN ('primary', 'identifier', 'name_distance')),
  match_confidence  real CHECK (match_confidence BETWEEN 0 AND 1),
  pipeline_run_id   bigint REFERENCES pipeline_runs (id),
  UNIQUE (source_id, source_record_id)
);
CREATE INDEX facility_source_records_facility_idx ON facility_source_records (facility_id);

CREATE TABLE facility_services (
  facility_id     uuid NOT NULL REFERENCES facilities (id) ON DELETE CASCADE,
  service_code    text NOT NULL REFERENCES services (code),
  source_id       smallint NOT NULL REFERENCES data_sources (id),
  evidence_level  evidence_level NOT NULL CHECK (evidence_level <> 'unknown'),
  available       boolean NOT NULL DEFAULT true,
  evidence_detail text NOT NULL,
  source_date     date,
  valid_until     date,
  PRIMARY KEY (facility_id, service_code, source_id),
  CHECK (evidence_level <> 'verified' OR valid_until IS NOT NULL)
);
CREATE INDEX facility_services_service_idx ON facility_services (service_code, evidence_level);

-- Best available evidence per facility and service. A source that reports the
-- service as unavailable (e.g. OSM emergency=no) overrides weaker evidence.
CREATE VIEW facility_service_best AS
SELECT
  fs.facility_id,
  fs.service_code,
  CASE
    WHEN bool_or(NOT fs.available AND fs.evidence_level >= 'reported')
     AND NOT bool_or(fs.available AND fs.evidence_level = 'verified')
    THEN 'unknown'::evidence_level
    ELSE max(fs.evidence_level) FILTER (WHERE fs.available)
  END AS evidence_level,
  bool_or(NOT fs.available) AS reported_unavailable
FROM facility_services fs
GROUP BY fs.facility_id, fs.service_code;

CREATE TABLE verification_records (
  id                   bigserial PRIMARY KEY,
  facility_id          uuid REFERENCES facilities (id) ON DELETE SET NULL,
  source_id            smallint NOT NULL REFERENCES data_sources (id),
  verification_type    text NOT NULL,
  status               text NOT NULL,
  certified_on         date,
  valid_until          date,
  source_facility_name text NOT NULL,
  source_facility_type text,
  source_state         text,
  source_district      text,
  match_status         text NOT NULL CHECK (match_status IN ('matched', 'ambiguous', 'unmatched')),
  match_score          real CHECK (match_score BETWEEN 0 AND 1),
  match_notes          text,
  raw                  jsonb NOT NULL,
  CHECK (match_status <> 'matched' OR facility_id IS NOT NULL)
);
CREATE INDEX verification_records_facility_idx ON verification_records (facility_id);

CREATE TABLE duplicate_candidates (
  facility_a      uuid NOT NULL REFERENCES facilities (id) ON DELETE CASCADE,
  facility_b      uuid NOT NULL REFERENCES facilities (id) ON DELETE CASCADE,
  name_similarity real NOT NULL,
  distance_m      real NOT NULL,
  decision        text NOT NULL CHECK (decision IN ('kept_separate', 'needs_review')),
  reason          text NOT NULL,
  PRIMARY KEY (facility_a, facility_b),
  CHECK (facility_a < facility_b)
);

-- Place gazetteer -------------------------------------------------------------

CREATE TABLE places (
  id          serial PRIMARY KEY,
  osm_id      text NOT NULL UNIQUE,
  name        text NOT NULL,
  name_en     text,
  search_name text NOT NULL,
  place_type  text NOT NULL CHECK (place_type IN ('city', 'town', 'village', 'suburb', 'hamlet')),
  population  integer CHECK (population >= 0),
  state_id    smallint REFERENCES states (id),
  district_id integer REFERENCES districts (id),
  geom        geometry(Point, 4326) NOT NULL
);
CREATE INDEX places_geom_gix ON places USING gist (geom);
CREATE INDEX places_search_trgm ON places USING gin (search_name gin_trgm_ops);

-- Accessibility analysis --------------------------------------------------------

CREATE TABLE analysis_runs (
  id           serial PRIMARY KEY,
  created_at   timestamptz NOT NULL DEFAULT now(),
  code_version text,
  parameters   jsonb NOT NULL,
  inputs       jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes        text NOT NULL DEFAULT '',
  is_current   boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX analysis_runs_one_current ON analysis_runs (is_current) WHERE is_current;

CREATE TABLE access_hexes (
  run_id      integer NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  h3_index    text NOT NULL,
  state_id    smallint REFERENCES states (id),
  district_id integer REFERENCES districts (id),
  geom        geometry(Polygon, 4326) NOT NULL,
  PRIMARY KEY (run_id, h3_index)
);
CREATE INDEX access_hexes_geom_gix ON access_hexes USING gist (geom);

CREATE TABLE access_cells (
  run_id           integer NOT NULL,
  h3_index         text NOT NULL,
  service_code     text NOT NULL REFERENCES services (code),
  mode             travel_mode NOT NULL,
  evidence_scope   evidence_scope NOT NULL,
  women_pop        real NOT NULL CHECK (women_pop >= 0),
  minutes_median   real,
  share_within_30  real CHECK (share_within_30 BETWEEN 0 AND 1),
  share_within_60  real CHECK (share_within_60 BETWEEN 0 AND 1),
  share_within_120 real CHECK (share_within_120 BETWEEN 0 AND 1),
  e2sfca           real CHECK (e2sfca >= 0),
  access_class     access_class NOT NULL,
  PRIMARY KEY (run_id, h3_index, service_code, mode, evidence_scope),
  FOREIGN KEY (run_id, h3_index) REFERENCES access_hexes (run_id, h3_index) ON DELETE CASCADE
);

CREATE TABLE district_access (
  run_id           integer NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  district_id      integer NOT NULL REFERENCES districts (id),
  service_code     text NOT NULL REFERENCES services (code),
  mode             travel_mode NOT NULL,
  evidence_scope   evidence_scope NOT NULL,
  women_pop        real NOT NULL CHECK (women_pop >= 0),
  minutes_median   real,
  share_within_30  real CHECK (share_within_30 BETWEEN 0 AND 1),
  share_within_60  real CHECK (share_within_60 BETWEEN 0 AND 1),
  share_within_120 real CHECK (share_within_120 BETWEEN 0 AND 1),
  e2sfca_mean      real CHECK (e2sfca_mean >= 0),
  facility_count   integer NOT NULL DEFAULT 0 CHECK (facility_count >= 0),
  access_class     access_class NOT NULL,
  explanation      jsonb NOT NULL,
  PRIMARY KEY (run_id, district_id, service_code, mode, evidence_scope)
);

CREATE TABLE state_data_coverage (
  run_id          integer NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  state_id        smallint NOT NULL REFERENCES states (id),
  category_code   text NOT NULL REFERENCES facility_categories (code),
  mapped_count    integer NOT NULL CHECK (mapped_count >= 0),
  official_count  integer CHECK (official_count >= 0),
  official_source text,
  coverage_ratio  real,
  PRIMARY KEY (run_id, state_id, category_code)
);

CREATE TABLE underserved_clusters (
  id                 serial PRIMARY KEY,
  run_id             integer NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  service_code       text NOT NULL REFERENCES services (code),
  mode               travel_mode NOT NULL,
  evidence_scope     evidence_scope NOT NULL,
  label              text NOT NULL CHECK (label IN ('underserved', 'data_gap')),
  confidence         text NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  women_affected     real NOT NULL CHECK (women_affected >= 0),
  cell_count         integer NOT NULL CHECK (cell_count > 0),
  minutes_mean       real NOT NULL,
  minutes_max        real NOT NULL,
  state_ids          smallint[] NOT NULL DEFAULT '{}',
  district_ids       integer[] NOT NULL DEFAULT '{}',
  geom               geometry(MultiPolygon, 4326) NOT NULL,
  centroid           geometry(Point, 4326) NOT NULL,
  explanation        jsonb NOT NULL,
  nearest_facilities jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX underserved_clusters_geom_gix ON underserved_clusters USING gist (geom);
CREATE INDEX underserved_clusters_run_idx ON underserved_clusters (run_id, service_code, mode, evidence_scope);

-- Down Migration

DROP TABLE IF EXISTS underserved_clusters;
DROP TABLE IF EXISTS state_data_coverage;
DROP TABLE IF EXISTS district_access;
DROP TABLE IF EXISTS access_cells;
DROP TABLE IF EXISTS access_hexes;
DROP TABLE IF EXISTS analysis_runs;
DROP TABLE IF EXISTS places;
DROP TABLE IF EXISTS duplicate_candidates;
DROP TABLE IF EXISTS verification_records;
DROP VIEW IF EXISTS facility_service_best;
DROP TABLE IF EXISTS facility_services;
DROP TABLE IF EXISTS facility_source_records;
DROP TABLE IF EXISTS facilities;
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS facility_categories;
DROP TABLE IF EXISTS districts;
DROP TABLE IF EXISTS states;
DROP TABLE IF EXISTS pipeline_runs;
DROP TABLE IF EXISTS data_sources;
DROP TYPE IF EXISTS medicine_system;
DROP TYPE IF EXISTS evidence_scope;
DROP TYPE IF EXISTS access_class;
DROP TYPE IF EXISTS travel_mode;
DROP TYPE IF EXISTS facility_level;
DROP TYPE IF EXISTS ownership_type;
DROP TYPE IF EXISTS evidence_level;
