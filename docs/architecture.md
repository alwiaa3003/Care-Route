# Architecture

CareRoute has three parts that share one contract:

1. **An offline Python pipeline** downloads open data, builds the facility database and runs the national accessibility analysis.
2. **A Node/Express API** serves facilities, recommendations, routes, insights and vector tiles from PostGIS.
3. **A React web app** offers *Explore Healthcare* (finding care) and *Accessibility Insights* (where access is missing).

The taxonomy (services, categories, evidence levels, thresholds and emergency numbers) lives in one JSON file, `packages/shared/src/taxonomy.json`. The pipeline, API and web app all read it, so a threshold changed there changes everywhere.

## System

```mermaid
flowchart LR
  subgraph Sources["Open data sources"]
    OSM["OpenStreetMap<br/>India extract"]
    LQ["NHSRC LaQshya<br/>certifications (PDF)"]
    WP["WorldPop 2020<br/>female age bands"]
    MAP["Malaria Atlas Project<br/>friction surfaces"]
    SOI["Survey of India<br/>boundaries"]
    HDI["Health Dynamics of India<br/>(manual download)"]
  end

  subgraph Pipeline["Python pipeline (offline)"]
    P1["extract, normalise,<br/>validate, deduplicate"]
    P2["LaQshya parse<br/>and match"]
    P3["population and<br/>friction grids (1 km)"]
    P4["travel time, E2SFCA,<br/>district and H3 summaries"]
    P5["underserved-area<br/>detection (DBSCAN)"]
    P6["load"]
  end

  DB[("PostgreSQL 17<br/>+ PostGIS 3.5")]

  subgraph API["Express API (Node 22)"]
    R1["/facilities, /places, /meta"]
    R2["/recommendations, /routes"]
    R3["/insights/*"]
    R4["/tiles/*.mvt"]
  end

  OSRM["OSRM<br/>(FOSSGIS public or self-hosted)"]
  WEB["React web app<br/>MapLibre GL, Recharts"]
  BASE["OpenFreeMap<br/>basemap tiles"]

  OSM --> P1 --> P2
  LQ --> P2
  WP --> P3
  MAP --> P3
  SOI --> P1
  HDI -.-> P5
  P2 --> P4
  P3 --> P4 --> P5 --> P6 --> DB
  DB --> R1 & R2 & R3 & R4
  R2 <--> OSRM
  R1 & R2 & R3 & R4 --> WEB
  BASE --> WEB
```

In production, the web app is a static build served from the same origin as the API, so the browser only talks to one host. Exceptions: the basemap tiles come from OpenFreeMap, and the browser never calls OSRM directly. Routing always goes through the API, which rounds the origin and applies rate limits.

## Repository layout

```
apps/api/            Express API: routes/, repos/ (SQL), services/recommend.ts, routing/ (OSRM adapter)
apps/web/            React app: pages/, explore/, insights/, map/, components/, api/ (typed client)
packages/shared/     Taxonomy JSON, Zod request schemas, response types, geo helpers
pipeline/            Python package careroute_pipeline (one module per step) and pytest tests
db/migrations/       SQL migrations (node-pg-migrate)
infra/               docker-compose (PostGIS, optional OSRM) and osrm/prepare.sh
data/                raw/ (downloads), interim/ (grids, summaries), processed/ (parquet): git-ignored
docs/                This documentation and the Stage 1 research report
```

## Pipeline

```mermaid
flowchart TB
  D["download<br/>(manifest with SHA-256)"] --> B["boundaries<br/>SoI states and districts, LGD codes"]
  B --> X["extract-osm<br/>3 filtered passes with pyosmium"]
  X --> F["facilities<br/>normalise, validate, dedupe, area assignment,<br/>norm-based expected services"]
  F --> L["laqshya<br/>parse PDF, match by name, type and district"]
  L --> H["hdi<br/>official state facility counts (PDF tables,<br/>checked against All India totals)"]
  H --> PO["population<br/>women per 1 km cell (3 groups); friction in min/cell"]
  PO --> A["accessibility<br/>MCP travel time × 8 services × 2 modes × 2 scopes;<br/>E2SFCA; H3 and district summaries"]
  A --> C["clusters<br/>weighted DBSCAN; data-gap vs underserved labels,<br/>using mapping coverage from hdi"]
  C --> LD["load<br/>one transaction: replace pipeline tables,<br/>record the analysis run"]
  A -.-> V["validate-travel<br/>sample compared with OSRM routes"]
```

Each step reads the previous step's files, so any step can be re-run on its own: `python -m careroute_pipeline <step>`. `all` runs every step after `download` in order. The national grid is EPSG:7755 (India LCC) at 1 km, 2,864 × 3,270 cells, with 2.74 million populated cells.

## API internals

- **Routes** validate input with the shared Zod schemas, then call **repos**: SQL against PostGIS, with parameters always bound. User input is never concatenated into SQL.
- **`services/recommend.ts`** selects candidates with PostGIS KNN per evidence level, asks the travel service for times, computes the Pareto frontier and writes the reasons.
- **`routing/`**: `OsrmProvider` (table and route requests, origin rounding) wrapped in `GuardedProvider`, which serialises requests to 1 per second for the public server, keeps a short queue and trips a circuit breaker after 3 failures for 60 seconds. `TravelService` turns a failure into the labelled straight-line estimate.
- **Tiles**: `ST_AsMVT` per request, with a small in-memory LRU cache keyed by layer, tile and filters. Cluster outlines are simplified in degrees before reprojection, which made them about 200 times faster.
- **Middleware order**: pino-http (path only) → helmet → CORS (configured origins) → compression (including vector tiles) → JSON body (10 KB) → rate limiters → routes → 404 → error handler.

## Web app

- **Routing**: `/` home, `/explore`, `/facility/:id`, `/insights`, `/about`. Explore and Insights are lazy-loaded with the map bundle.
- **Data**: TanStack Query over a typed `api` client that throws `ApiError` with the server's code and message. 4xx responses are not retried.
- **Maps**: MapLibre GL with the OpenFreeMap Positron style. Its boundary layers are removed and Survey of India boundaries drawn instead. Facilities, cluster outlines and hexagons come from the API's vector tiles. District access colours come from GeoJSON joined to the district table.
- **State in the URL**: Explore keeps only the service and travel mode in the URL, never the location. Insights keeps service, scope, mode, state and metric, so a view can be shared.
- **Location**: requested only after the user agrees in an explanation step, held in memory, sent only in request bodies, never in URLs or storage.

## Database

```mermaid
erDiagram
  data_sources ||--o{ facilities : "primary source"
  data_sources ||--o{ facility_source_records : ""
  data_sources ||--o{ facility_services : ""
  data_sources ||--o{ verification_records : ""
  pipeline_runs ||--o{ facilities : "loaded by"
  states ||--o{ districts : ""
  states ||--o{ facilities : ""
  districts ||--o{ facilities : ""
  facility_categories ||--o{ facilities : ""
  facilities ||--o{ facility_source_records : "provenance"
  facilities ||--o{ facility_services : "service claims"
  services ||--o{ facility_services : ""
  facilities ||--o{ verification_records : "certifications"
  facilities ||--o{ duplicate_candidates : "pairs kept apart"
  states ||--o{ places : ""
  analysis_runs ||--o{ access_hexes : ""
  access_hexes ||--o{ access_cells : "per service, mode, scope"
  analysis_runs ||--o{ district_access : ""
  districts ||--o{ district_access : ""
  analysis_runs ||--o{ state_data_coverage : ""
  analysis_runs ||--o{ underserved_clusters : ""

  facilities {
    uuid id PK "UUIDv5 of the primary OSM record"
    text name
    text category_code FK
    ownership_type ownership
    medicine_system system_of_medicine
    text eligibility_note "restricted groups"
    text address_locality_pincode
    text phone_email_website_opening_hours
    geometry geom "Point 4326"
    int coord_precision_m
    text_array quality_flags
    real completeness
    timestamptz source_updated_at
  }
  facility_services {
    uuid facility_id PK
    text service_code PK
    smallint source_id PK
    evidence_level evidence_level "expected, reported, verified"
    bool available "false = source says not offered"
    text evidence_detail
    date source_date
    date valid_until "required for verified"
  }
  verification_records {
    bigserial id PK
    uuid facility_id FK
    text verification_type
    date certified_on
    date valid_until
    text match_status "matched, ambiguous, unmatched"
    real match_score
  }
  underserved_clusters {
    serial id PK
    int run_id FK
    text service_code
    travel_mode mode
    evidence_scope evidence_scope
    text label "underserved or data_gap"
    text confidence
    real women_affected
    real minutes_mean "null if unreachable over land"
    geometry geom "smoothed display outline"
    jsonb explanation
    jsonb nearest_facilities
  }
  district_access {
    int run_id PK
    int district_id PK
    text service_code PK
    travel_mode mode PK
    evidence_scope evidence_scope PK
    real share_within_30_60_120
    real minutes_median
    real e2sfca_mean
    access_class access_class
    jsonb explanation
  }
```

Other notes:

- **`facility_service_best`** (a view) gives the best evidence per facility and service. A source reporting a service as unavailable outweighs weaker positive claims unless a verified claim exists.
- **Loads are all-or-nothing.** A load empties and reloads every pipeline-owned table in one transaction, records a new `analysis_runs` row as current (`is_current` is unique when true), and logs the attempt in `pipeline_runs`. If anything fails, the transaction rolls back and the previous data stays live. Facility ids are UUIDv5 of the primary OSM record, so links to facility pages survive reloads.
- **Indexes**: GiST on every geometry (and on `geom::geography` for KNN in metres), trigram GIN on normalised facility and place names, and B-tree on category, state and district.
- **Checks** encode the evidence rules in the database itself: a `verified` claim must have `valid_until`; a `matched` certification must have a facility; PIN codes must be six digits; shares must lie between 0 and 1.

Migrations are plain SQL with up and down sections. The round trip (up, down to empty, up again) was run on a scratch database and produced an identical schema.

## Deployment shape

The project is currently run locally (Docker Desktop for PostGIS). A deployment needs:

- PostgreSQL with PostGIS (managed or container), loaded by running the pipeline's `load` step against it.
- The API, run as `node dist/server.js` behind a reverse proxy that terminates TLS, with `TRUST_PROXY=1`, `CORS_ORIGIN` set to the site's origin and `NODE_ENV=production`.
- The web build (`apps/web/dist`) served as static files, with `/api` proxied to the API.
- Routing: either the public FOSSGIS server (light use only, under its usage policy) or a self-hosted OSRM prepared with `infra/osrm/prepare.sh`.

Nothing has been deployed publicly. That requires the project owner's approval.
