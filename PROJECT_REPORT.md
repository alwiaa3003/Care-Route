# CareRoute: Project Report

*Women's healthcare accessibility and infrastructure intelligence for India*
*Report date: 26 December 2026*

## 1. Summary

CareRoute is a web platform with two purposes:
- helping women in India find the healthcare they need;
- showing planners and researchers where access to that care is missing.

It covers eight services: general care, gynaecology, maternity care, obstetrics, diagnostics, cervical screening, breast health and emergency care.

The hardest problem was data, not software. Open Indian data says where facilities are, but rarely which services they actually provide. CareRoute's central design choice follows from that. Every claim that a facility offers a service carries an **evidence level**:
- **Verified:** a valid national certification.
- **Reported:** stated by the data source.
- **Expected:** what national norms say a public facility of that level should offer.
- **Unknown.**

The level travels with the claim through recommendations, maps and statistics. Nothing is presented as more certain than the evidence allows.

The finished system has five parts:
- **A reproducible Python pipeline.** It turns 138,978 OpenStreetMap records into 121,927 deduplicated facilities with provenance, and links 1,248 LaQshya certification records to them. It then models travel time from each of India's 2.74 million populated square kilometres to every service, for motorised and walking travel.
- **A PostGIS database** holding facilities, evidence, certifications and analysis results.
- **An Express API** for search, explainable recommendations, OSRM road routing with an honest fallback, insights and vector tiles.
- **A React web app** with *Explore Healthcare*, *Accessibility Insights*, facility pages showing their sources, and an About page explaining every method.
- **Tests and documentation:** 224 automated tests, a migration round-trip check, and a validation of the travel model against 198 real road routes.

Headline finding, from current open data: **69.7% of women aged 15–49 live within an hour's modelled motorised travel of a facility where maternity care is confirmed by a source. Counting public facilities that national norms expect to offer it, the figure rises to 90.4%.** The 21-point difference is largely a gap in service *information*. CareRoute reports the two figures separately instead of choosing one.

## 2. Problem

A woman looking for a gynaecologist, a safe place to deliver or a cervical screening has few reliable tools. General map apps list "hospitals" but say nothing about services, and nothing about whether a public facility actually provides what national norms expect of it. For planners, national statistics count facilities, but counts do not say how far women must travel, or where the gaps are.

Three features of the Indian data shaped the project (Stage 1 report, section 5):

1. **Services are rarely recorded.** The only open, independent verification found was NHSRC's LaQshya certification of labour rooms and maternity theatres.
2. **The most complete registry is closed.** The ABDM Health Facility Registry, about 5.47 lakh facilities, is limited to approved integrators. CareRoute does not use it.
3. **Counts mislead.** Few facilities in a district may reflect missing data, not missing care. An honest tool has to tell the two apart.

## 3. Objectives and scope

| Objective | Delivered |
|---|---|
| Interactive OSM-compatible map with facility filters, place search and popups | MapLibre map with vector tiles; filters for service, evidence and category; place and facility search; selection card |
| Search by service, with unverified data shown as unverified | 8 services; four evidence levels shown on every card, map point and facility page |
| Explainable recommendations, not just the nearest, with no pseudo-clinical score | Pareto frontier over evidence and travel time, with plain-language reasons and trade-offs |
| Real road routing, road vs straight-line distance distinguished, failures stated | OSRM through a rate-limited, circuit-broken adapter; road and straight-line distances both shown; labelled estimate when routing fails |
| Accessibility analysis with a transparent method and no invented population figures | National 1 km travel-time model, WorldPop women by age group, E2SFCA, district classes; method published and parameters in one file |
| Underserved-area detection that does not rely on counts alone | Population-weighted DBSCAN; "likely data gap" separated from "underserved", using evidence and official mapping-coverage checks; confidence capped where coverage is unknown |
| Insights dashboard with state, district and facility-type filters, and no fabricated statistics | Every figure comes from the API; areas with too little data are marked "not assessed" rather than estimated |
| Facility pages with provenance, verification status and dates | Sources with record links, licences and edit dates; per-service claims with dates; certifications with validity; quality flags explained |
| Security, privacy and medical safety | No accounts; consent before location; location never stored; validation, rate limits, logs without personal data; emergency numbers first |

Out of scope: appointments, reviews, telemedicine, and any personal health information.

## 4. Data

Full details are in [docs/data-sources.md](docs/data-sources.md).

| Source | Role | Licence |
|---|---|---|
| OpenStreetMap India (Geofabrik, 25 Dec 2026) | Facilities, places, reported services | ODbL 1.0 |
| NHSRC LaQshya master data (8 Apr 2026) | Verified maternity and obstetric services | Government publication, with attribution |
| IPHS 2022; MoHFW NCD screening guidelines | Expected services (norms only) | Government publication |
| WorldPop 2020 age/sex, 1 km, UN-adjusted (R2025A) | Women per cell, in three age groups | CC BY 4.0 |
| Malaria Atlas Project 2020 friction surfaces | Motorised and walking travel time | CC BY 3.0 |
| Survey of India boundaries (via DataMeet) | States, districts, map boundaries | CC0 |
| Health Dynamics of India 2024–25 (MoHFW) | Official state counts of functioning public facilities (as on 31 March 2025) for mapping coverage | Government publication; downloaded by hand, tables extracted and checked against All India totals |
| CAG audit reports No. 2 of 2024 (Maharashtra) and No. 3 of 2024 (West Bengal) | Only the statements that rural hospitals (and in West Bengal block PHCs) are CHCs | Government publication |

Every download is recorded with its URL, size, SHA-256 checksum and time.

## 5. Solution

**Explore Healthcare.** The user picks a service and a travel method, then searches for a place or shares their location after a consent step. CareRoute shows:
- an emergency call card first, for emergency searches;
- a note if road routing is unavailable;
- the "options to consider", each with its evidence badge, travel time, method, road and straight-line distances, and reasons;
- slower or restricted options, with explanations.

Users can show a route on the map or compare up to three facilities. Zoomed in without a starting point, the panel lists facilities in view. All facilities appear on the map, coloured by evidence for the chosen service.

**Accessibility Insights.** Filters for service, evidence scope (confirmed only, or including expected), travel mode, state and map metric. Below them:
- a headline figure, with a refusal to give one when data is too thin;
- a district map that turns into 36 km² hexagons when zoomed in, with underserved-area outlines;
- a detail panel for any district or area;
- a table of underserved areas with each one's quickest option;
- state rankings, a data-coverage panel, a sortable district table, and evidence and category breakdowns.

Every chart can be shown as a table.

**Facility pages.** Services with evidence and sources, certifications, contact details, provenance (source record link, licence, last edit, load date, position accuracy, completeness), quality flags in plain language, and a link to correct the facility in OpenStreetMap.

**About.** The method, evidence levels, recommendation logic, travel model, accessibility measures, cluster rules, sources (served live from the database), privacy and limitations.

**Design.**
- A warm, light palette with a serif display face (Source Serif 4) and Public Sans for text.
- Data colours validated for colour-vision deficiency: blue for evidence, terracotta for access, and hatching for "not assessed".
- Labels always accompany colour.
- Layouts work at 390 px wide: on phones the Explore page orders search, then map, then results.

## 6. Architecture

Details are in [docs/architecture.md](docs/architecture.md).

The pipeline writes to PostGIS. The API reads from PostGIS and calls OSRM. The web app reads only from the API, plus OpenFreeMap basemap tiles. A shared TypeScript package holds the taxonomy and request schemas, so the API's validation and the web app's types cannot drift apart. One JSON file defines services, thresholds and weights for all three parts.

Notable engineering decisions:
- **Vector tiles from PostGIS** (`ST_AsMVT`) for facilities, underserved areas and hexagons, with an in-memory cache and compression. Cluster outlines are simplified in degrees before reprojection: 11 s became 0.02–0.46 s.
- **Display-only smoothing** of underserved-area outlines (closing, hole filling, simplification) in the pipeline, with figures always computed from the 1 km cells.
- **All-or-nothing loads:** a load replaces every pipeline table in one transaction.
- **Routing guard:** one request a second to the public server, a short queue, and a circuit breaker. The origin is rounded to about 100 m.

## 7. Methods

Details are in [docs/methodology.md](docs/methodology.md).

- **Deduplication:** pairs within 300 m; merged at ≥ 92% name similarity within 200 m, unless the names differ in a meaningful word ("women", "ESIC", "new" and so on) or the categories are incompatible. Uncertain pairs are kept apart and recorded.
- **LaQshya linking:** same state and district, compatible type, and distinctive-word name similarity of at least 85, with a 5-point lead over the runner-up. Anything less is not linked.
- **Recommendations:** nearest candidates per evidence level, one OSRM table request, Pareto frontier, plain-language reasons. Restricted-eligibility facilities are never put forward.
- **Travel time:** Dijkstra over MAP friction at 1 km, for 8 services × 2 modes × 2 evidence scopes.
- **Measures:** shares of women within 30, 60 and 120 minutes; median time; E2SFCA (60-minute catchment, weights 1/0.68/0.22); district classes (good at ≥ 80% within the good threshold, poor below 50% within the limited threshold).
- **Underserved areas:** population-weighted DBSCAN (5 km, 5,000 women) over cells beyond the threshold, then labelled as a *likely data gap* or *underserved*.

## 8. Results

### National access (motorised; women within each service's benchmark)

| Service | Benchmark | Confirmed only | Including expected | Median time (confirmed) |
|---|---|---|---|---|
| Maternity care | 60 min | 69.7% | 90.4% | 34 min |
| Obstetrics | 120 min | 78.7% | 89.4% | 53 min |
| Gynaecology | 60 min | 42.7% | 60.1% | 76 min |
| Emergency | 120 min | 76.4% | 98.6% | 56 min |
| Diagnostics | 60 min | 50.6% | 96.1% | 59 min |
| General care | 60 min | 97.4% | 97.4% | 6 min |
| Cervical screening | 60 min | not assessed | 93.2% | — |
| Breast health | 60 min | not assessed | 96.4% | — |

Walking-only access is far lower. For example, 20.4% of women aged 15–49 live within an hour's walk of confirmed maternity care. That is why underserved areas are identified for motorised travel only.

### What the results show

1. **Information gaps are as large as access gaps.** For diagnostics, confirmed information covers 2,284 facilities; adding norm-based expectations brings 21,266. For cervical screening, no facility has confirmed information at all. The single most useful improvement to India's open health data would be machine-readable lists of services, starting with what IPHS already expects.
2. **Specialist care is the real gap.** Even counting expected services, 40% of women aged 15–49 live more than an hour from gynaecology, against about 10% for maternity care.
3. **Geography is uneven.** Small and urban states and union territories (Chandigarh, Delhi, Goa, Puducherry, Kerala) have near-universal confirmed maternity access within an hour. Hill and island areas lag: the Andaman and Nicobar districts have no confirmed maternity facility reachable over land, and Arunachal Pradesh, Nagaland and Ladakh are near zero.
4. **Underserved areas:** 8,473 across services and scopes. Checked against official facility counts, 6,371 are likely data gaps and 2,102 are underserved (769 with high confidence). Of the data gaps, 2,099 would mostly be within reach if norm-expected services exist, and 4,272 are in states where fewer than half of the relevant public facilities are mapped. For confirmed maternity care, 925 of 985 areas are likely data gaps.
5. **The map is far from complete.** Against Health Dynamics of India 2024–25, about 15% of sub-centres, 44% of PHCs, 56% of CHCs, 36% of sub-district hospitals and 73% of district hospitals are mapped. Some of the shortfall is naming: facilities known by state-specific names are counted only where an official source gives the level (Maharashtra's and West Bengal's rural hospitals and West Bengal's block PHCs are CHCs), so true coverage is probably higher elsewhere.

## 9. Evaluation

### Automated checks (all passing at the time of writing)

| Check | Result |
|---|---|
| ESLint (TypeScript and React hooks rules) | clean |
| TypeScript, all three workspaces | clean |
| Production builds | shared, API and web succeed; the map worker is emitted |
| Shared package tests | 10 |
| API integration tests (Supertest, real PostGIS test database) | 45 |
| Web tests (Vitest, React Testing Library) | 47, covering the consent flow, location kept out of URLs, emergency first, estimate labelling, provenance, search, insufficient-data refusal, data-coverage panel |
| Pipeline tests (pytest) | 122 |
| pyflakes | clean |
| Migrations up → down → up on a scratch database | schema identical |

### Travel model validation

198 modelled travel times were compared with OSRM road routes, from a seeded sample across four time bands:
- **Ranking:** rank correlation 0.90.
- **Level:** modelled times are a median 1.24× OSRM's free-flow times, rising from 1.02 for short trips to 1.51 for 2–3 hour trips.
- **Benchmark:** the two agree on which side of 60 minutes a place falls in 83% of cases.

Because OSRM ignores traffic, the model is the more conservative of the two, so the access shares are unlikely to be overstated.

### Performance (local, full national data)

| | |
|---|---|
| Typical JSON endpoints | under 100 ms |
| Recommendations, excluding routing | about 100 ms |
| Insights summary | about 0.4 s |
| Vector tiles | 0.02–0.46 s uncached; instant from cache |
| Boundaries | 210 KB (states) and 680 KB (districts) gzipped; cached and warmed at startup |
| Web bundles (gzipped) | 108 KB main; 127 KB Insights; 268 KB map library, loaded only with map pages |

### Manual review

Headless-browser screenshots at 1440 px, 1280 px and 390 px were reviewed for every page. Problems found and fixed included:
- a map container collapsing to zero height;
- a sticky filter bar covering mobile screens;
- a table forcing horizontal scrolling on phones;
- overlapping chart labels;
- zero-value bars losing their labels;
- an "unreachable" label that hid the real reason (no boat travel in the model);
- a table column whose "nearest verified" facility contradicted the area's average time.

## 10. Ethics, privacy and safety

- **No personal data is collected.** There are no accounts, cookies or analytics. Location is used only after consent, only for the request, and never stored, logged or put in a URL. The public router receives a rounded origin.
- **No fabricated data.** Facilities, statistics and evidence all come from sources. Unknowns stay unknown. Combinations with too little data are withheld rather than estimated. The test fixtures use obviously fictional names.
- **Access rules were respected.** The ABDM registry, which needs approval, was not used. MoHFW's site, which refuses automated clients, was not scraped: the publication is to be downloaded by hand. Public routing is used within its one-request-a-second policy.
- **Medical safety:** a disclaimer on every results page; emergency numbers on every page; emergency searches show "call 112 or 108" before any facility. Wording avoids implying that a facility is good, safe or currently open.

## 11. Decisions taken during the build

These are recorded here so they can be revisited:

1. **Underserved areas for motorised travel only.** Walking-only areas would cover most of India and would not help to prioritise.
2. **Minimum supply rule.** A service and scope combination with fewer than 100 facilities nationally is "not assessed".
3. **Routing origin rounded** to 3 decimal places (about 100 m) for the public router.
4. **Smoothed outlines** for underserved areas, for display only.
5. **Vector tiles** for clusters and hexagons; the clusters JSON returns centroids only.
6. **Response compression**, including vector tiles.
7. **Code licence left as `UNLICENSED`** until the project owner chooses one.
8. **OpenFreeMap basemap**: free and keyless. Survey of India boundaries are drawn over it.
9. **Light theme only** for now.

## 12. Limitations and future work

The main limits:
- service evidence is thin and mostly unverified;
- mapping completeness is known only at state level, and facilities with state-specific names are undercounted;
- the travel model ignores traffic, seasons, public transport and boats;
- population figures are modelled;
- nothing is known about quality, capacity or cost.

Full discussion and future scope are in [docs/limitations.md](docs/limitations.md).

## 13. Status and next steps

The application, pipeline, tests and documentation are complete for local use. Outstanding:

1. **More state-specific facility names:** Maharashtra's and West Bengal's rural hospitals and West Bengal's block PHCs are now classified as CHCs, from CAG audit reports. Other names, such as Tamil Nadu's government hospitals and Bihar's referral hospitals, need an official source for their level before they can be classified the same way.
2. **Self-hosted OSRM:** optional. The script is ready, but all-India preprocessing needs more memory than Docker gets by default on the development machine.
3. **Version control and deployment:** no git repository has been created, and nothing has been committed, pushed or deployed. Each step needs the project owner's approval.
