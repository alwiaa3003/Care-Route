-- Up Migration

-- Some populated cells cannot reach any facility over land (for example islands without a facility of
-- the required kind). Their travel time is undefined, not large: record those women separately and
-- allow the travel-time summaries to be NULL when no cell in a cluster is reachable.
ALTER TABLE underserved_clusters
  ALTER COLUMN minutes_mean DROP NOT NULL,
  ALTER COLUMN minutes_max DROP NOT NULL,
  ADD COLUMN women_unreachable real NOT NULL DEFAULT 0 CHECK (women_unreachable >= 0);

COMMENT ON COLUMN underserved_clusters.minutes_mean IS
  'Women-weighted mean modelled travel time over reachable cells; NULL when no cell reaches a facility over land.';
COMMENT ON COLUMN underserved_clusters.women_unreachable IS
  'Women in cluster cells from which no facility of the required kind is reachable over land.';

-- Down Migration

ALTER TABLE underserved_clusters DROP COLUMN women_unreachable;
DELETE FROM underserved_clusters WHERE minutes_mean IS NULL OR minutes_max IS NULL;
ALTER TABLE underserved_clusters
  ALTER COLUMN minutes_mean SET NOT NULL,
  ALTER COLUMN minutes_max SET NOT NULL;
