# CareRoute: Stage 1 Research and Feasibility Report

**Date:** 26 December 2026
**Status:** Draft for approval. Nothing has been implemented yet.

---

## 0. Summary

CareRoute is feasible with free and open-source tools. The main obstacle is the data, not the technology.

1. **Open Indian data rarely says which services a facility actually provides.** That covers gynaecology, delivery care, cervical screening and diagnostics. The one exception is the NHSRC LaQshya certification list, which verifies labour rooms and maternity operating theatres, and it covers only about 1,250 facilities. CareRoute therefore needs an explicit evidence model. Every claim that a facility offers a service records how it is known, where it came from and when. The recommendation and accessibility algorithms work from these evidence levels and never assume a service exists.
2. **OpenStreetMap is the best open base layer.** Between 2019 and 2021 it absorbed the geocoded part of the government's National Hospital Directory and NIN health-facility directories, about 33,000 hospitals, and it also holds facilities mapped by volunteers. It is ODbL-licensed, current and downloadable in bulk.
3. **The most complete official registry cannot be used.** The ABDM Health Facility Registry lists about 5.47 lakh facilities, but bulk and API access is limited to approved ABDM integrators. CareRoute will not use it, and the report explains why.
4. **Accessibility can be analysed nationally.** The analysis computes travel time with a least-cost-path (Dijkstra) search over published 1 km friction surfaces from the Malaria Atlas Project, for motorised travel and for walking only. It weights the results by modelled counts of women in the relevant age group from WorldPop. A sample of the estimates is checked against real OSRM road routes.
5. **User-facing routing uses OSRM** behind a provider interface. Development uses a public OSRM server; self-hosting OSRM through Docker is optional. When routing fails, the product says so and does not quietly fall back to straight-line distance.

Section 12 lists the decisions that need your approval.

---

## 1. Workspace and environment inspection

| Item | Finding | Implication |
|---|---|---|
| Project folder | Empty, not a git repository | Fresh start; no existing work to preserve |
| Node.js / npm | v22.15.1 / 10.9.2 | Fine for Vite, React and Express |
| Python | 3.13.3 (pandas 3.1.1, numpy 2.5.1 installed) | GeoPandas, rasterio, scikit-learn and scikit-image still need installing, preferably in a virtual environment |
| PostgreSQL | `C:\Program Files\PostgreSQL\15` contains **only pgAgent**: no server binaries, no service, no PostGIS | **PostgreSQL and PostGIS must be installed** before Stage 3 |
| Docker / WSL | Neither installed | Self-hosted OSRM requires Docker, which on Windows requires WSL2 |
| Git / GitHub CLI | Git 2.52, `gh` installed | Ready; no commits or repositories without your approval |
| Hardware | 15.4 GB RAM, about 276 GB free disk | Enough for a national 1 km raster analysis. Running OSRM preprocessing for all of India would use most of the RAM; it fits better one Geofabrik zone at a time |

---

## 2. Existing platforms and what they offer

| Platform | Audience | What it offers | What it lacks for this problem |
|---|---|---|---|
| **ABDM Health Facility Registry** ([facility.abdm.gov.in/searchV2](https://facility.abdm.gov.in/searchV2)) | Public, integrators | The official registry, about 5.47 lakh facilities as of August 2026. Search by name, location, speciality and type | No travel times, no comparison, no accessibility analysis. APIs need ABDM sandbox credentials, testing and a security audit. No open bulk download |
| **PM-JAY hospital finder** (hospitals.pmjay.gov.in) | Scheme beneficiaries | About 30,000 empanelled hospitals, searchable by state, district, type and specialty | Covers only scheme empanelment, which changes over time. No map routing or gap analysis |
| **Google Maps, Practo, Justdial** | Urban consumers | Wide commercial coverage, reviews, opening hours | Services are user-generated and unverified. No public-health hierarchy (sub-centre, PHC, CHC, FRU). Data cannot be reused. Practo is focused on urban private doctors |
| **ISRO Bhuvan: National Health Resource Repository** (CBHI/MoHFW) | Planners | A geospatial inventory of public and private health establishments, about 10 lakh records according to an NRSC presentation | Built for planners. I could not confirm that it can be downloaded publicly. Not focused on women. No recommendations |
| **Healthsites.io** | Global, NGOs | A global facility map and API built on OSM (ODbL) | Generic. No Indian evidence model for services. No accessibility analysis |
| **NHSRC Quality & Patient Safety portal** (NQAS / LaQshya) | Programme managers | Lists of certified facilities. The dashboard showed 21,094 NQAS, 1,253 LaQshya labour-room and 920 LaQshya maternity-OT certifications when checked | Not a facility finder. No coordinates. Facility names only |
| **WHO AccessMod 5** | GIS analysts | Open-source modelling of accessibility, coverage and where to add facilities | Requires GIS expertise and the analyst's own data preparation. No interface for the public |
| **Malaria Atlas Project global travel-time maps** (Weiss et al., *Nature Medicine* 2020) | Researchers | 1 km global rasters of travel time to the nearest facility, motorised and walking only | Static. Measures time to any facility, regardless of which services it offers |
| **Academic studies**, e.g. E2SFCA maternal-care access in the Indian Sundarbans (Vadrevu and Kanjilal 2016) | Researchers | Rigorous local accessibility measurement | One-off studies covering a single block. Not turned into tools |

## 3. The gap CareRoute addresses

No existing tool does all of the following together:

1. **Search by women's health service with honest labels.** Each facility-service claim is marked *verified*, *reported by source*, *expected under national norms* or *unknown*, and always carries its source and date.
2. **Explainable recommendations based on evidence and road travel time, not proximity.** A nearby hospital with no confirmed gynaecology service never ranks above one with confirmed service unless the trade-off is shown explicitly (Section 7.3).
3. **Accessibility analysis weighted by the women who need each service.** Demand is the relevant female population (for example women aged 15–49 for maternity care) rather than total population. Motorised and walking-only results are shown side by side. This matters because many rural women do not have independent access to motorised transport.
4. **Underserved-area detection that accounts for population and data coverage**, so that missing data is not reported as missing care.
5. **Open, reproducible and attributed**, serving both an individual looking for care and a planner looking at gaps.

---

## 4. Indian healthcare and supporting datasets

### 4.1 Healthcare facility sources

| Source | Fields | Coverage | Women's services? | Format and access | Licence | Freshness | Decision |
|---|---|---|---|---|---|---|---|
| **OpenStreetMap** (Geofabrik India extract and 6 zone extracts) | name; `amenity=hospital/clinic/doctors`; `healthcare=*`; `healthcare:speciality=*` (`gynaecology` covers obstetrics and gynaecology); `emergency=*`; `operator:type`; `addr:*`; `contact:*`; `source=OpenGovernmentData` on imported records | All of India. Healthcare objects grew from 6,956 to 48,101 during the 2019–21 RMSI import, about 33,000 of them hospitals | Only where `healthcare:speciality` is tagged, which is rare | `.osm.pbf` downloads (zones of 91–518 MB). Overpass allows ≤10,000 queries and ≤1 GB per day, but bulk files are the better choice | **ODbL 1.0**: attribution required; any public derived database must be shared alike | Extracts rebuilt daily | **Primary source** |
| **National Hospital Directory with Geo Code** (NIHFW/MoHFW; data.gov.in, AIKosh) | As mapped by the OSM import: `Hospital_Category`, `Address`, `State_Name`, `District_Name`, `Taluka_Name`, `pincode`, `Telephone`, `Mobile_Number`, `Emergency_Services`, `Website`, **`Specialties`**, `Facilities`, coordinates | 30,274 records, of which **19,322 lacked coordinates** according to the import team's analysis | Partly: free-text `Specialties` | data.gov.in API with a **free API key that you would need to register for**. AIKosh lists a 9.86 MB download | GODL-India (OSMF has judged it ODbL-compatible) | The catalogue says "updated till last month", but the metadata says static, published 10 August 2017. **Treat it as a 2017 snapshot** | Secondary; add it if you obtain a key. Its geocoded records are mostly in OSM already |
| **NIN Health Facilities with Geo Code** (MoHFW) | Public facilities with a National Identification Number: sub-centres, PHCs, CHCs, sub-district hospitals, district hospitals | 192,905 records, of which 25,915 lacked coordinates | Facility type only | Same as above | GODL-India | Same uncertainty | Secondary. NIN is a useful stable ID for deduplication and linkage |
| **All India Health Centres Directory** | Sub-centres, PHCs, CHCs, district and state hospitals with geolocation | National, as of October 2016 | No | data.gov.in / AIKosh | Open Government License – India | 2016 | Fallback only |
| **ABDM Health Facility Registry** | The most complete and current registry | About 5.47 lakh facilities | Specialities | Sandbox registration, approval and security audit; meant for integrators | ABDM terms | Live | **Not used.** Scraping the public search would bypass the intended access route. Listed as a possible future integration if NHA grants access |
| **NHSRC LaQshya master list** (PDF dated 8 April 2026) | State, district, facility type, facility name, **department (labour room / maternity OT)**, certification status, result date, **validity date** | About 1,250 certified labour rooms and 920 maternity OTs | **Yes. This is the strongest verified signal for delivery and obstetric care** | Public PDF on qps.nhsrcindia.org. Must be linked to facilities by fuzzy matching on name and district | **No open licence stated.** It is a public government publication; I would use it with attribution | Updated periodically; certificates are valid for about 3 years | **Recommended enrichment**, subject to your approval (Section 12) |
| **IPHS 2022 norms** (NHSRC/MoHFW) | Services each facility level is *expected* to provide, e.g. 24×7 comprehensive emergency obstetric and newborn care (CEmONC) at FRU CHCs | Facility types | Yes, but as norms only | PDF | Government publication | 2022 (FRU guidance revised in 2025) | Used **only** as a clearly labelled "expected, not confirmed" evidence level. Health Dynamics of India reports a shortfall of about **74%** of the obstetricians and gynaecologists required at CHCs, so norms are not a reliable guide to what exists |
| **Health Dynamics of India** (formerly Rural Health Statistics) 2022–23 | Official numbers of sub-centres, PHCs and CHCs by state; specialist shortfalls | National | Staffing only | PDF/Excel | Government publication | 2022–23 | Used for a **data-coverage index**: facilities mapped compared with the official count |

### 4.2 Population, boundaries, travel and map sources

| Source | Use in CareRoute | Format | Licence | Notes |
|---|---|---|---|---|
| **WorldPop 2020 age and sex structures**, 1 km, constrained, UN-adjusted (DOI 10.5258/SOTON/WP00698) | Demand: women 15–49 (maternity, obstetrics, gynaecology); women 30–64 (screening; the closest 5-year bands to the programme's 30–65 target); all women (general care) | GeoTIFF per sex and 5-year age band | WorldPop products are normally CC BY 4.0; **I will confirm this for the India files on download** | These are modelled estimates, not census counts, and will be labelled as such |
| Meta High Resolution Settlement Layer: women of reproductive age (HDX) | Alternative 30 m demand layer | CSV / GeoTIFF | To be confirmed | Much larger files; Meta disclaims accuracy. Kept as a fallback |
| **Census 2011** | District populations for cross-checking WorldPop | Tables | Government publication | Still the latest official census. Census 2027 enumeration takes place in February 2027 (reference date 1 March 2027) |
| **NFHS-5 district fact sheets** (2019–21) | Context on the dashboard only, e.g. institutional births by district. **Not used in any score** | data.gov.in / rchiips.org | To be confirmed | Survey estimates with confidence intervals |
| **Survey of India state and district boundaries** (via LGD/Bharatmaps mirrors in `ramSeraph/indian_admin_boundaries`) | Map overlay, district aggregation, coordinate checks | GeoJSONL | The mirror states CC0 with attribution to DataMeet and the original source. The 2021 Geospatial Guidelines name SoI boundary data as **the standard for political maps of India** and say it is to be "easily downloadable for free" | geoBoundaries (CC BY 4.0) is a fallback, but it may not match the SoI depiction |
| **Malaria Atlas Project 2020 friction surfaces**, motorised and walking only, 1 km | Travel-time surfaces for the national analysis | GeoTIFF via MAP GeoServer | **CC BY 3.0** according to MAP's open-access policy; cite Weiss et al. 2020 | Built from OSM roads and land cover around 2019–2020. Assumes travel by the fastest available mode |
| **OSM road network** (Geofabrik) | OSRM routing graph | `.osm.pbf` | ODbL | Daily |
| **OpenFreeMap** basemap | Vector basemap tiles | OpenMapTiles schema | Free, no API key, no request limits, commercial use allowed; attribution to OpenMapTiles and OSM required | **No SLA**. An OSM-derived basemap shows international boundaries according to OSM's "on the ground" policy. Vector tiles let us hide those lines and draw SoI boundaries instead (Section 11) |
| **Place search** | Searching cities, districts and villages | Our own gazetteer built from OSM `place=*` and SoI districts, stored in PostGIS with trigram search | ODbL | The public Nominatim service forbids autocomplete and bulk use, so CareRoute will not depend on it |

### 4.3 Access attempts

- data.gov.in returned **HTTP 403** to automated fetching, and a direct request from this machine was blocked by policy. I did not try to work around either block. The legitimate route is a free API key that you register for yourself; it would be kept in `.env` and never committed.
- I could not confirm the exact schemas on data.gov.in directly. The field names above come from the OSM community's import documentation and the catalogue descriptions. They will be checked against the real files if we ingest them.

---

## 5. Data availability and licensing limitations

1. **Service data is sparse.** I expect only a small share of facilities to have any service tag. I will measure the actual share in Stage 3 and show it in the dashboard. The product is designed so that missing service information is visible, not hidden.
2. **Coordinates are incomplete and imprecise.** 64% of National Hospital Directory records had no coordinates. The OSM import documentation says imported positions are "generally never more than 150–200 meters" from the real location. Each record will carry its coordinate precision and validation flags.
3. **Data is old.** The government directories date from 2016–2017. The OSM import was a one-off with "no plans" for updates. Every facility will show its source and last-updated date.
4. **Access is restricted in places.** The ABDM registry is closed to us, data.gov.in needs an API key, and I could not confirm public download access to Bhuvan.
5. **ODbL share-alike applies.** If the processed facility database is published (through the public API or as downloads), it must be offered under ODbL and credit "© OpenStreetMap contributors". GODL sources need attribution to the ministry, and CC BY sources (WorldPop, MAP) need attribution and citation.
6. **The LaQshya list has no explicit licence.** I propose using it with attribution and a note in the documentation; this needs your approval.
7. **Population figures are modelled** (WorldPop 2020). The census is 15 years old.
8. **Map boundaries must follow SoI** wherever the political map of India is shown.

---

## 6. Recommended architecture

This follows your preferred stack. Within the options you allowed, I recommend **TypeScript** throughout and **MapLibre GL JS** rather than Leaflet. MapLibre renders vector tiles on the GPU, which handles more than 50,000 clustered facility points smoothly. It also lets the app hide basemap layers, which the boundary-compliance fix in Section 11 needs, and style the map precisely. No paid services are involved.

```mermaid
flowchart LR
  subgraph Browser
    WEB["React + TS + Vite<br/>MapLibre GL · Recharts<br/>TanStack Query"]
  end
  subgraph API["Node 22 + Express (TS)"]
    V["Zod validation<br/>rate limiting · helmet"]
    S["Facility search · Recommendation engine<br/>Insights · Places"]
    R["Routing adapter<br/>(OSRM public / OSRM self-hosted)<br/>cache · timeout · circuit breaker"]
  end
  DB[("PostgreSQL 17 + PostGIS<br/>pg_trgm")]
  OSRM["OSRM<br/>(FOSSGIS public or Docker)"]
  TILES["OpenFreeMap vector tiles"]
  subgraph Pipeline["Python data pipeline (offline, reproducible)"]
    P1["Ingest: OSM PBF · LaQshya · SoI · WorldPop · MAP"]
    P2["Clean → validate → dedupe → enrich"]
    P3["Accessibility (Dijkstra on friction surface)<br/>E2SFCA · DBSCAN clusters"]
  end
  WEB -->|REST /api/v1| V --> S --> DB
  S --> R --> OSRM
  WEB --> TILES
  P1 --> P2 --> P3 --> DB
```

- **Frontend:** React, TypeScript, Vite, React Router, TanStack Query, MapLibre GL JS, Recharts, CSS Modules with design tokens, and a high-quality open icon set (Lucide).
- **Backend:** Express in TypeScript, Zod, `express-rate-limit`, `helmet`, `pino` logging with location data scrubbed, centralised error handling, `pg` (node-postgres), and `node-pg-migrate` for migrations.
- **Database:** PostgreSQL 17 with PostGIS 3.5/3.6 and `pg_trgm`.
- **Pipeline:** Python 3.13 with pandas, GeoPandas, Shapely, pyproj, rasterio, scikit-learn, scikit-image (`MCP_Geometric`), pyosmium, rapidfuzz, h3 and pytest. Every run is recorded with its parameters and input-data versions.
- **What is computed where:** accessibility and clusters are precomputed in batch, versioned by `analysis_run`. Recommendations and routes are computed for each request.
- **Administrative functions:** none are exposed on the web in v1. The pipeline runs from the command line only, which is the simplest way to keep administration restricted.

**Infrastructure options (needs your approval, see Section 12):**

| | A. Docker Desktop + WSL2 (recommended) | B. Native installers |
|---|---|---|
| PostGIS | `postgis/postgis` container | EDB PostgreSQL 17 installer plus the PostGIS bundle |
| OSRM | Self-hosted container is possible (India or zone extracts; car and foot profiles) | Public OSRM only |
| Setting up a fresh machine | One `docker compose up`; same as deployment | Manual steps per operating system |
| Cost | Free (Docker Desktop is free for personal and educational use and for small businesses) | Free |
| Machine impact | Installing WSL2 and Docker needs admin rights and a reboot | Lighter |

---

## 7. Recommended algorithms

### 7.1 Data pipeline and deduplication

1. **Normalise.** Clean Unicode and whitespace, and canonicalise Indian facility-name abbreviations (*PHC*, *CHC*, *SDH*, *DH*, *Govt.*, *UPHC*, *HWC*, *AAM*). Map OSM tags and government types to a single CareRoute category list: sub-centre/HWC, PHC, CHC (FRU or non-FRU), sub-district hospital, district hospital, medical college or tertiary hospital, private hospital, clinic, maternity home, diagnostic laboratory or imaging centre.
2. **Validate coordinates.** Reject `(0,0)`, nulls and points outside the SoI India polygon. Detect swapped latitude and longitude. Flag points that fall outside the district named in the record. Flag low precision (fewer than 3 decimal places). Flag many facilities sharing one coordinate, which usually means records were placed at a district centroid.
3. **Deduplicate (entity resolution).**
   - *Blocking:* only compare candidate pairs within about 500 m of each other (a spatial grid), or pairs that share an identifier (NIN, OSM `ref`, phone number).
   - *Pair features:* Jaro–Winkler and token-set similarity of normalised names, distance, compatible categories, shared identifiers, and whether an OSM record is tagged `source=OpenGovernmentData`.
   - *Conservative decision rules:* merge automatically only when an identifier is shared, or when name similarity is at least 0.92, the facilities are no more than 200 m apart and their categories are compatible. Pairs scoring between the thresholds are recorded as *possible duplicates* and **are not merged**. Facilities with different roles on the same campus (for example "District Hospital" and "District Women's Hospital") are never merged.
   - *Clustering:* union-find, with a guard against transitive chaining: every pair inside a merged group must also be compatible.
   - *Survivorship:* each field is taken from the highest-priority source, and the lineage of every field is kept.
4. **Preserve provenance.** Every source record is stored as-is in `facility_source_records` and linked to the canonical facility, with the match method and confidence.

### 7.2 Service evidence model

| Level | Meaning | Example |
|---|---|---|
| `verified` | A current third-party verification with a validity date | A valid LaQshya labour-room certificate supports "delivery care". A LaQshya maternity-OT certificate supports "obstetric surgery" |
| `reported` | Stated by the data source | OSM `healthcare:speciality=gynaecology`; the National Hospital Directory `Specialties` field; OSM `emergency=yes` |
| `expected` | Expected for this facility type under national norms, **not confirmed** | An FRU CHC is expected to provide CEmONC under IPHS 2022 |
| `unknown` | No information | Shown as "Service not verified. Call ahead" |

Each `facility_services` row stores the level, source, source date, evidence detail and validity window. The interface shows the level in words and never as a bare tick mark.

### 7.3 Recommendation engine (explainable, no opaque score)

Inputs: an origin point (used only for the request and never stored), a service *S*, a travel mode, and an optional maximum time.

1. **Find candidates.** A PostGIS nearest-neighbour query (`ORDER BY geom <-> :origin`) returns up to 200 facilities within an initial radius of 100 km, widening the search if too few are found. Results are split into those with evidence for *S* and those near by with service unknown.
2. **Get road travel times.** One OSRM `table` request (1 origin × up to about 25 destinations per evidence tier) returns road duration and distance. If routing fails, the fallback is straight-line distance times a documented circuity factor, labelled **"rough estimate: road route unavailable"**. Estimates are never mixed silently with road results.
3. **Rank on the Pareto frontier of evidence and time.** A facility is *recommended* if no other facility has both stronger evidence for *S* and a shorter travel time. Within that set, facilities are ordered by evidence level and then by travel time. Remaining facilities are listed under "Other nearby facilities" with their labels. This avoids arbitrary weights and makes the trade-off explicit, for example: *"Nearest with **verified** delivery care: X, 48 min by road. Y is closer (12 min), but its maternity service is only expected under IPHS norms, not confirmed."*
4. **Break ties** by facility level (higher referral levels for emergency obstetric needs) and then by data completeness.
5. **Explain each result.** Each result carries structured reasons (service evidence with source and date, travel time with method, missing fields, trade-off notes), and the interface turns them into plain sentences.
6. **Handle emergencies separately.** For emergency services, the screen first shows **112** (national emergency), plus **108** (ambulance) and **102** (free transport for pregnant women and infants), which most states run. Only then does it list the nearest facilities with emergency evidence. No automated ranking stands between the user and emergency help.

### 7.4 Routing

- OSRM `route` returns the polyline geometry, distance and duration; `table` returns travel times to many destinations at once. The supported modes are **driving and walking**.
- **Provider:** development uses the FOSSGIS public OSRM server (routing.openstreetmap.de), which offers car, bike and foot profiles. Its stated limits are one request per second, an application-specific User-Agent and OSM attribution; these come from a third-party summary and **must be checked against FOSSGIS's own terms before use**. Production or heavy use would use self-hosted OSRM in Docker. OpenRouteService (free key, server-side only) is a fallback adapter; its published free-plan quotas conflict, so I will confirm them at sign-up.
- **Protections:** the server throttles its own requests, caches results by origin rounded to about 100 m plus the facility, times out after 5 seconds and uses a circuit breaker. The interface shows clear loading, failure and estimate states.

### 7.5 Accessibility analysis (offline batch)

1. **Grid.** The WorldPop 1 km grid, clipped to the SoI India boundary. Results are aggregated to H3 resolution 6 hexagons (about 36 km²) for the map and to districts for the dashboard.
2. **Travel-time surfaces.** For each service category and minimum evidence level, a multi-source Dijkstra search on the 8-connected friction raster (`skimage.graph.MCP_Geometric`) starts from all qualifying facility cells. It gives T_S(cell), the estimated minutes to the nearest qualifying facility, separately for **motorised** and **walking-only** travel.
3. **Supply against demand: Enhanced Two-Step Floating Catchment Area (E2SFCA; Luo and Qi 2009).** Catchments are defined by travel time, using Gaussian-weighted bands of 0–15, 15–30 and 30–60 minutes. Supply is one unit per facility, because capacity such as beds is mostly missing; adding capacity is listed as future work. Demand is the female population relevant to each service. The output is facilities per 100,000 relevant women, adjusted for distance decay.
4. **Documented, configurable classification.** These are *accessibility categories* and must never be read as medical risk.
   - General, gynaecology and diagnostic services: **Good** ≤30 min, **Limited** 30–60 min, **Poor** >60 min. The 60-minute mark follows Weiss et al. 2020.
   - Emergency obstetric and surgical capability: Good ≤60 min, Limited 60–120 min, **Poor** >120 min. The 2-hour threshold follows the Lancet Commission on Global Surgery, whose benchmark procedures include caesarean section.
   - A secondary flag marks low supply relative to population when the E2SFCA ratio is in the bottom national quintile.
   - District results are population-weighted, for example *"62% of women aged 15–49 live within 60 min (motorised estimate) of a facility with reported or verified maternity services."* Each district stores the inputs behind its category as an explanation.
5. **Validation and sensitivity.** About 500 random grid cells, each paired with its nearest facility, are compared with OSRM road durations, and the correlation and median absolute error are reported. The analysis also reports how classifications shift when thresholds move by ±25%.
6. **Data-coverage index.** For each state, the number of public facilities mapped is compared with the official count from Health Dynamics of India 2022–23. Where coverage is low, results are labelled **low confidence**.

### 7.6 Underserved-area detection

1. **Candidate cells.** A cell qualifies if T_S is above the *Poor* threshold **and** the relevant female population density is above a minimum. This excludes uninhabited forest, desert and high mountain.
2. **Population-weighted DBSCAN.** scikit-learn's DBSCAN runs with the haversine metric and a ball tree, with `sample_weight` set to each cell's population of relevant women. A point therefore becomes a core point only when at least *M* such women live within ε, for example ε = 5 km and *M* = 5,000; both values are documented and sensitivity-tested. This anchors clusters in population rather than in point density. HDBSCAN is run as a comparison.
3. **Outputs for each cluster.** A hull polygon, the number of women affected, mean and maximum travel time, the nearest facilities at each evidence level, a confidence rating from the data-coverage index, and a plain-language reason.
4. **Guards.** No area is flagged on facility counts alone. Where the data-coverage index is low, a cluster is labelled a **data gap** rather than underserved.
5. **Stretch goals (only after the core works):**
   - A greedy *maximal covering location problem* over existing public facilities without confirmed service *S*. It asks: if these *k* facilities offered *S*, how many more women would be within 60 minutes? The greedy method is guaranteed to reach at least about 63% (1 − 1/e) of the optimum, and results are framed as planning exploration.
   - Getis–Ord Gi\* hotspot statistics (PySAL `esda`) at the H3 level.

---

## 8. Proposed database design

```mermaid
erDiagram
  states ||--o{ districts : contains
  districts ||--o{ facilities : located_in
  facility_categories ||--o{ facilities : classifies
  facilities ||--o{ facility_source_records : "provenance"
  data_sources ||--o{ facility_source_records : supplies
  facilities ||--o{ facility_services : offers
  services ||--o{ facility_services : "is offered"
  data_sources ||--o{ facility_services : evidences
  facilities ||--o{ verification_records : "verified by"
  data_sources ||--o{ verification_records : issues
  facilities ||--o{ duplicate_candidates : "possible dup"
  analysis_runs ||--o{ cell_access : produces
  analysis_runs ||--o{ district_access : produces
  analysis_runs ||--o{ underserved_clusters : produces
  services ||--o{ district_access : "measured for"
  districts ||--o{ district_access : "measured in"
  pipeline_runs ||--o{ facility_source_records : loaded
  places }o--|| districts : "in"
```

| Table | Key columns and constraints |
|---|---|
| `states`, `districts` | Primary keys; unique `lgd_code`; `geom MultiPolygon(4326)` with a GIST index; `districts.state_id` foreign key |
| `facility_categories` | `code` unique; `level` enum (primary, secondary, tertiary, diagnostic, other) |
| `services` | `code` unique (e.g. `gynaecology`, `maternity_delivery`, `obstetric_surgery`, `cervical_screening`, `breast_health`, `diagnostics_lab`, `diagnostics_imaging`, `emergency`, `general`); demand group |
| `data_sources` | name, publisher, URL, licence, attribution text, date retrieved, source version |
| `facilities` | UUID primary key; name (with a trigram GIN index); category foreign key; ownership enum; address fields; phone, email and website (nullable, **never invented**); state and district foreign keys; `geom Point(4326)` with a GIST index; `coord_precision_m`; validation flags; `completeness` (0–1, computed); `first_seen`, `last_source_update` |
| `facility_source_records` | source foreign key and `source_record_id` (unique together); raw `jsonb`; `match_method`; `match_confidence`; pipeline-run foreign key |
| `facility_services` | primary key (facility, service, source); `evidence_level` enum; `evidence_detail`; `source_date`; `valid_until`; check that `verified` implies `valid_until` is set |
| `verification_records` | facility, source, type (e.g. `laqshya_lr`), status, `certified_on`, `valid_until`, how the facility was matched |
| `duplicate_candidates` | facility pair; similarity features; decision (`merged`, `kept_separate`, `needs_review`) |
| `places` | gazetteer name, type (city, town, village), `geom`, district foreign key, trigram index |
| `analysis_runs`, `pipeline_runs` | parameters `jsonb`, code version, input data versions, timestamps |
| `cell_access` | run, H3 cell, service, mode, travel minutes, E2SFCA ratio, category, population |
| `district_access` | run, district, service, mode, population-weighted shares, category, explanation `jsonb` |
| `underserved_clusters` | run, service, mode, `geom Polygon`, women affected, statistics, confidence, explanation |

Migrations use `node-pg-migrate`. Seed scripts load only reference data (categories, services, sources). There are no fake facilities. Development fixtures for tests are labelled `DEV FIXTURE` and are never loaded into a running app database.

---

## 9. Proposed application structure

```
careroute/
├─ apps/
│  ├─ web/                 React + TS + Vite (pages, components, map, charts)
│  └─ api/                 Express + TS (routes, services, routing adapters, db)
├─ packages/
│  └─ shared/              Shared TS types, Zod schemas, service/category codes
├─ pipeline/               Python package: ingest/, clean/, dedupe/, enrich/, analysis/, load/, tests/
├─ db/
│  ├─ migrations/
│  └─ seeds/
├─ infra/                  docker-compose.yml (postgis, optional osrm), env templates
└─ docs/                   README parts, API reference, methodology, data sources, report
```

**Pages:** Home (the problem and the entry point to search) · Explore Healthcare (map with search, service and type filters, a results list, a recommendation panel and comparison of up to 3 facilities with routes) · Facility details (`/facility/:id`) · Accessibility Insights (dashboard filtered by state, district and facility type; accessibility map; clusters) · About and Methodology (data sources, algorithms, limitations, disclaimers, attribution).

**REST API (v1, all inputs validated):**

| Method and path | Purpose |
|---|---|
| `GET /api/v1/facilities` | Filter by `bbox`, `category`, `service`, `minEvidence`, `state`, `district`, `q`; cursor pagination |
| `GET /api/v1/facilities/:id` | Full detail, including services with evidence, sources and verification |
| `GET /api/v1/places/search?q=` | Gazetteer autocomplete |
| `POST /api/v1/recommendations` | `{lat, lon, service, mode, maxMinutes}`: ranked results with reasons |
| `GET /api/v1/routes` | `from`, `to` (facility id), `mode`: geometry, distance, duration, method |
| `POST /api/v1/routes/compare` | One origin to up to 3 facilities |
| `GET /api/v1/insights/summary` | Counts and distributions, with filters |
| `GET /api/v1/insights/districts` | District accessibility comparison |
| `GET /api/v1/insights/access-grid` | H3 accessibility cells for the map, by bounding box |
| `GET /api/v1/insights/clusters` | Underserved clusters |
| `GET /api/v1/meta/services`, `/categories`, `/sources`, `/coverage` | Reference data and data-coverage index |
| `GET /api/v1/health` | Liveness and readiness |

**Privacy:** no accounts. Location is used only when the user explicitly allows it, is never stored or logged, and is rounded for cache keys. There are no tracking cookies. Secrets live only in server-side `.env`.

---

## 10. Development roadmap

| Stage | Deliverables | Exit criteria (reported to you) |
|---|---|---|
| **2. Architecture and design** | Monorepo scaffold; DDL migrations; OpenAPI spec; design tokens (warm neutral palette, typography, spacing); wireframes for the main pages | Migrations apply to an empty PostGIS database; you review the design direction |
| **3. Data engineering** | Ingest OSM, SoI, LaQshya, WorldPop and MAP; clean, validate, deduplicate and enrich; load into PostGIS; provenance records; data-quality report (actual counts, share with services, share with coordinate problems) | Pipeline reruns reproducibly; pytest suite passes; data-quality report published in `docs/` |
| **4. Core application** | API (facilities, places, detail); map with clustering, filters and search; facility pages; loading, empty and error states | Vitest, React Testing Library and Supertest suites pass; works on mobile and desktop |
| **5. Algorithms and analytics** | Recommendation engine; routing adapters; accessibility batch; E2SFCA; DBSCAN clusters; Insights dashboard | Algorithm unit tests pass; validation against OSRM reported |
| **6. Quality** | Edge-case tests; accessibility audit (keyboard, contrast); performance tuning; responsive pass; data-integrity checks | Lint, type checks, tests and production build all pass |
| **7. Documentation and delivery** | README; architecture and database diagrams; API docs; methodology; data citations; PROJECT_REPORT.md; environment docs; deployment guide | Clean setup tested from scratch; ready for your review before any commit, push or deployment |

---

## 11. Technical risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Service data is sparse | Weak service-based search | Evidence model; LaQshya linkage; norms labelled "expected"; "call ahead" interface; the share of facilities with service data is shown openly |
| Coordinates are missing or wrong | Wrong map positions and distances | Validation rules, precision field, district-polygon check; records without usable coordinates are kept but excluded from spatial analysis, and counted |
| Duplicates between OSM imports and government data | Inflated counts, cluttered map | Conservative entity resolution, possible duplicates held for review, tests on labelled pairs |
| Data is out of date | Closed or relocated facilities shown | Source dates shown everywhere; "last updated" on each facility; scheduled re-ingestion documented |
| Public routing limits or downtime | Routes fail | Provider adapter, caching, throttling, circuit breaker, honest fallback; self-hosted OSRM option |
| Friction surface assumes motorised transport and dates from about 2019–20 | Travel times may be too optimistic | Walking-only scenario shown alongside; validation against OSRM; labelled as estimates |
| Map boundary compliance in India | Legal and credibility risk | SoI boundaries for every political overlay; basemap country-boundary layers hidden through MapLibre styling; noted in About |
| Low data coverage mistaken for underservice | False "underserved" labels | Data-coverage index; "data gap" label; population thresholds |
| Licence compliance (ODbL share-alike, CC BY, GODL) | Licensing problems | Attribution in the interface and docs; ODbL notice on any published data; licence recorded per source in `data_sources` |
| Medical misinterpretation | User harm | No diagnosis or treatment content; disclaimers; emergency numbers first; "accessibility, not medical risk" stated wherever categories appear |
| Local environment (no PostGIS or Docker) | Blocks Stage 3 | Install decision in Section 12 |
| Dataset size and RAM | Slow processing | Windowed raster operations; zone-by-zone OSRM; H3 aggregation for the web |
| Scope creep | Delays | Stretch goals (MCLP, Gi\*) only after the definition of done is met |

---

## 12. Decisions requested

1. **Scope and architecture:** approve this scope, the stack (TypeScript, MapLibre GL, a monorepo) and the methods in Section 7.
2. **Local infrastructure:**
   - **A (recommended):** install WSL2 and Docker Desktop (needs admin rights and a reboot), then run PostGIS and optional OSRM in containers.
   - **B:** install PostgreSQL 17 and PostGIS natively, with public OSRM only.
3. **Data:**
   - May I use the NHSRC LaQshya list, which is a public government PDF with no explicit open licence, as the "verified" maternity signal, with attribution?
   - Will you register a free data.gov.in API key so the National Hospital Directory and NIN directories can be ingested? This is optional; OSM already contains most of their geocoded records.
4. **Public services in development:** may I call FOSSGIS OSRM and OpenFreeMap, and download from Geofabrik, MAP and WorldPop? All are free and need no keys. Only facility coordinates and the user's own requested route points would be sent, with nothing personal.
5. **Local git:** may I run `git init` with a `.gitignore` that excludes secrets and large data, without making any commits until you approve?

---

## Sources

- data.gov.in: [National Hospital Directory catalogue](https://data.gov.in/catalog/hospital-directory-national-health-portal), [NIN Health Facilities with Geo Code](https://data.gov.in/resource/nin-health-faclities-geo-code-and-additional-parameters-updated-till-last-month), [All India Health Centres Directory](https://data.gov.in/catalog/all-india-health-centres-directory)
- AIKosh: [National Hospital Directory with Geo Code](https://aikosh.indiaai.gov.in/home/datasets/details/national_hospital_directory_with_geo_code_and_additional_parameters_updated_till_last_month.html), [All India Health Centres Directory (Oct 2016)](https://aikosh.indiaai.gov.in/home/datasets/details/all_india_health_centres_directory_till_october_2016.html)
- OSM: [India Health Facilities Import](https://wiki.openstreetmap.org/wiki/India_Health_Facilities_Import), [India/Health](https://wiki.openstreetmap.org/wiki/India/Health), [Key:healthcare:speciality](https://wiki.openstreetmap.org/wiki/Key:healthcare:speciality), [RMSI: Enhancing India's Health Facility Database in OSM](https://www.rmsi.com/blog/2021/03/enhancing-indias-health-facility-database-in-openstreetmap/), [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API), [Geofabrik India](https://download.geofabrik.de/asia/india.html)
- ABDM: [Sandbox guidelines](https://abdm.gov.in:8081/uploads/sandbox_guidelines_b39bcce23e.pdf), [HFR pathways](https://abdm.gov.in:8081/uploads/HFR_Pathways_cbd50f5183.pdf), [HFR search](https://facility.abdm.gov.in/searchV2), [Digital Health News, HFR count 2026](https://www.digitalhealthnews.com/india-s-state-wise-digital-health-progress-in-2026-from-scale-to-utilization-interoperability-and-connected-care), [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2288848)
- PM-JAY: [Business Standard explainer](https://www.business-standard.com/health/ayushman-bharat-hospitals-how-to-find-free-treatment-in-your-area-125042300210_1.html)
- Bhuvan / NHRR: [NRSC NHRR](https://www.nrsc.gov.in/readmore_nhrr), [NRSC UIM presentation](https://www.nrsc.gov.in/sites/default/files/pdf/ebooks/UIM-2022/uim_15.pdf)
- NHSRC: [QPS portal](https://qps.nhsrcindia.org/), [LaQshya master data 08-04-2026](https://qps.nhsrcindia.org/sites/default/files/2026-04/LaQshya_Master_data-08-04-2026.pdf), [IPHS 2022 CHC](https://nhsrcindia.org/sites/default/files/CHC%20IPHS%202022%20Guidelines%20pdf.pdf), [IPHS 2022 PHC](https://nhsrcindia.org/sites/default/files/PHC%20IPHS_2022_Guideline_pdf.pdf), [FRU guidelines 2025](https://www.nhsrcindia.org/sites/default/files/2025-12/FRU%20guidenline%202%201.pdf)
- Specialist shortfall: [ThePrint on HDI 2022-23](https://theprint.in/health/rural-india-has-an-80-shortfall-of-specialist-doctors-mp-gujarat-tamil-nadu-worst-off/2259874), [Down to Earth](https://www.downtoearth.org.in/news/health/poor-infrastructure-staff-crunch-continue-to-plague-healthcare-in-rural-india-centre-87250)
- Population: [WorldPop India age/sex 2020](https://hub.worldpop.org/geodata/summary?id=50436), [Meta HRSL India/Pakistan on HDX](https://data.humdata.org/dataset/pakistan-india_all-files-high-resolution-population-density-maps), [Census 2027 PIB backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2255461), [NFHS-5 district fact sheets](https://rchiips.org/NFHS/factsheet_NFHS-5.shtml)
- Travel time: [Weiss et al. 2020, Nature Medicine](https://www.nature.com/articles/s41591-020-1059-1), [MAP accessibility data](https://malariaatlas.org/?p=458), [MAP open-access policy](https://malariaatlas.org/open-access-policy/), [Earth Engine: Oxford MAP accessibility 2019](https://developers.google.com/earth-engine/datasets/catalog/Oxford_MAP_accessibility_to_healthcare_2019)
- Accessibility method: [Vadrevu & Kanjilal 2016, E2SFCA in the Indian Sundarbans](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4897818/), [WHO AccessMod](https://www.who.int/tools/accessmod-geographic-access-to-health-care), [HDBSCAN docs](https://hdbscan.readthedocs.io/en/latest/how_to_use_epsilon.html), [GeoDa density clustering](https://geodacenter.github.io/workbook/99_density/lab9b.html)
- Routing: [OSRM about / demo policy](https://map.project-osrm.org/about.html), [FOSSGIS routing](https://routing.openstreetmap.de/about.html), [OSRM disk and memory](https://github.com/Project-OSRM/osrm-backend/wiki/Disk-and-Memory-Requirements), [OSRM Windows deps](https://project-osrm.org/docs/v26.6.1/windows-deps), [openrouteservice plans](https://openrouteservice.org/plans/), [openrouteservice restrictions](https://openrouteservice.org/restrictions/)
- Maps and boundaries: [OpenFreeMap](https://openfreemap.org/), [OpenFreeMap ToS](https://openfreemap.org/tos/), [ramSeraph/indian_admin_boundaries](https://github.com/ramSeraph/indian_admin_boundaries), [DST Geospatial Guidelines 2021](https://dst.gov.in/sites/default/files/Final%20Approved%20Guidelines%20on%20Geospatial%20Data.pdf), [geoBoundaries India on HDX](https://data.humdata.org/m/dataset/geoboundaries-admin-boundaries-for-india)
- Infrastructure: [PostgreSQL Windows installers](https://www.postgresql.org/download/windows/), [PostGIS PG17 win64 bundles](https://www.postgresql.org/ftp/postgis/pg17/v3.6.2/win64)
