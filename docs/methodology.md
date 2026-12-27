# Methodology

This page describes how CareRoute turns open data into the facility list, the recommendations and the accessibility figures. Every parameter named here is set in `packages/shared/src/taxonomy.json` or at the top of the pipeline module that uses it. Each pipeline step writes a summary to `data/interim/*_summary.json`, which is where the figures below come from. They describe the data loaded on 26 December 2026.

## 1. Facility database

**Extraction.** Three filtered passes over the OpenStreetMap India extract pull every object tagged `healthcare=*` or `amenity=hospital|clinic|doctors|nursing_home|health_post`, plus populated places for search: 138,978 health candidates in all.

**Normalisation** (`normalize.py`) assigns:
- a **category**: district hospital, sub-district hospital, CHC, PHC, sub-centre, hospital, medical college, maternity home, clinic, diagnostic centre or other. It uses `healthcare`/`amenity` tags, `health_facility:type`, and English and Hindi name patterns such as "PHC", "CHC", "Sub Centre", "Zila Chikitsalaya", "Sadar Hospital" and "Maternity Home".
  - **State-specific names.** Some states name a level differently, and these are used only where an official source says so. CAG audit reports state that Community Health Centres are called rural hospitals in Maharashtra (Report No. 2 of 2024, Chapter 1, footnote 7) and rural hospitals or block primary health centres in West Bengal (Report No. 3 of 2024, Chapter 1). Facilities in those states with those names, whose level is otherwise unstated, become CHCs, and so public facilities with norm-expected CHC services. Hospitals marked private or charitable, and names of teaching or trust hospitals (for example Acharya Vinoba Bhave Rural Hospital and Pravara Rural Hospital, both private medical-college hospitals), are left alone. 654 facilities were reclassified (327 Maharashtra and 329 West Bengal records before duplicates were merged). Each carries the flag `level_from_state_name`, explained on its facility page.
- an **ownership** (public, private, charitable or unknown), from `operator:type`, operator names and public-facility names.
- a **system of medicine** (allopathic, AYUSH or unknown).
- an **eligibility note** for facilities open only to some patients: ESIC, armed forces, railway, CGHS and police.

Records outside the project's scope (pharmacies, dental, veterinary, blood banks, alternative medicine only and similar), records without a name, and disused facilities are excluded. Each exclusion reason is counted. That leaves 123,488 records.

**Validation.**
- Coordinates must be present, finite, not (0, 0) and inside India's bounding box. Swapped latitude and longitude are detected. Points outside India's boundary are excluded.
- Position accuracy is estimated from the geometry and source. Facilities from the 2019–21 government directory import are flagged `imported_position_approximate` (45,164).
- Further flags: an address naming a different district from the one the point falls in (10,187); no contact details or address (11,826); several facilities sharing one coordinate (7).
- **Completeness** is the share of 7 useful details recorded: address, PIN code, phone, website or email, opening hours, ownership, and at least one specific service.

**Deduplication** (`dedupe.py`). Pairs within 300 m are compared with a strict token-sort name similarity:

| Condition | Decision |
|---|---|
| Incompatible categories (for example a diagnostic centre and a hospital) | kept separate |
| One name has a distinguishing word the other lacks ("women", "children", "eye", "ESIC", "new", "urban", "north" and about 60 others) | kept separate |
| Similarity ≥ 92% and ≤ 200 m apart | merged |
| Similarity ≥ 80% | kept separate, recorded as `needs_review` |

1,482 pairs were merged into 1,367 facilities, 1,418 pairs were recorded for review, and 293 were kept apart by rule. A merged facility keeps every source record in `facility_source_records`, so nothing is lost. The result is **121,927 facilities**. Each gets a stable id (UUIDv5 of its primary OSM record) and a state and district from Survey of India boundaries.

## 2. Service evidence model

Every claim that a facility offers a service is stored with its source, date, validity and a plain-language detail. The four levels are:

| Level | Meaning | Sources |
|---|---|---|
| **Verified** | A current third-party verification with a validity date | LaQshya certificates still valid on the analysis date |
| **Reported** | Stated by the data source, not independently checked | OSM tags (`healthcare:speciality`, `emergency=yes`, …), facility names ("Maternity Home", "Women's Hospital"), expired LaQshya certificates (the service existed when certified) |
| **Expected** | National norms say a public facility of this level should offer it | IPHS 2022 and the MoHFW NCD screening guidelines, applied only to facilities identified as public facilities of that level |
| **Unknown** | No information. Shown as "Not verified", never as unavailable. | — |

Norm-based expectations (from `taxonomy.json`, `normExpectations`):

| Level | Expected services |
|---|---|
| District hospital | general care, maternity, obstetrics, gynaecology, emergency, diagnostics |
| Sub-district hospital, CHC | general care, maternity, emergency, diagnostics |
| PHC | general care, diagnostics, cervical screening, breast health |
| Sub-centre (Ayushman Arogya Mandir) | breast health (clinical breast examination) |

**Best evidence** for a facility and service (the `facility_service_best` view) is the strongest positive claim. One exception: a source saying the service is *not* offered (for example `emergency=no`) outweighs any weaker positive claim, so the result is unknown unless a verified claim exists.

**LaQshya linking** (`laqshya.py`). The certification PDF is parsed table by table, with a repair for long district names that overflow into the facility-type column. Each row is then matched to a mapped facility:
1. Same state, then the same district where the district name can be matched.
2. A category compatible with the LaQshya facility type (DH, SDH, CHC, PHC, UCHC, UPHC, MC). A row named as a rural hospital ("RH …") may also match a CHC, whatever its listed type, because rural hospitals are CHCs in Maharashtra and West Bengal.
3. Name similarity on the distinctive words only. Generic words such as "hospital", "district", "government" and "health centre" are ignored.

A row is *matched* only if the best candidate scores at least 85 and beats the runner-up by at least 5 points. Otherwise it is *ambiguous* or *unmatched*, and no claim is made. A certified labour room gives verified maternity care. A certified maternity operation theatre gives verified obstetrics (caesarean section) and maternity care. Results: 1,248 matched, 148 ambiguous and 777 unmatched of 2,173 rows. 446 certificates were valid on the analysis date (27 December 2026), covering 163 facilities.

## 3. Recommendations (Explore)

The aim is to show sensible options and the trade-offs between them, without a score that could pass for clinical validation.

1. **Candidates.** For the chosen service, the nearest facilities by straight line within 150 km at each evidence level: up to 6 verified, 10 reported and 10 expected. A farther verified facility is therefore considered alongside a nearer expected one. AYUSH-only facilities, and services a source reports as unavailable, are left out.
2. **Travel.** One OSRM table request gives road time and distance from the starting point to every candidate.
   - With the public FOSSGIS server, the start is rounded to about 100 m, and requests are limited to one a second, with a circuit breaker.
   - If routing fails or is switched off, every option gets a **straight-line estimate**: straight-line distance × 1.4 (a typical circuity factor for Indian roads), at 30 km/h by vehicle or 4.5 km/h on foot. It is labelled "Estimate" wherever it appears.
   - A destination the router cannot reach gets an estimate too, never a silent gap.
3. **Options to consider** are the Pareto frontier over (evidence strength, travel time). An option is shown unless another is at least as well evidenced *and* at least as quick. The list typically holds the quickest facility with any evidence, then the quickest reported one, then the quickest verified one. Restricted-eligibility facilities are listed under "Other facilities" with their eligibility note and are never put forward.
4. **Reasons.** Each option says in words what is known: the evidence and its source and date, the travel time and method, the trade-off against the other options ("About 12 min farther than [option 1], but its maternity care information is stronger (verified rather than reported)"), missing details (no phone, approximate position) and eligibility.
5. **Emergency.** For emergency services, the app shows "call 112 or 108" with call buttons *before* any facility, and says not to wait to compare options.

## 4. Accessibility analysis (Insights)

**Grid.** India's outline is rasterised at 1 km in EPSG:7755 (India LCC): 2,864 × 3,270 cells, 2.74 million of them populated.

**Demand.** WorldPop 2020 female age bands are summed into three groups. Each service uses one group:

| Group | Women | Used for |
|---|---|---|
| All women and girls | 674.2 million | general care, diagnostics, emergency |
| Women aged 15–49 | 364.7 million | maternity, obstetrics, gynaecology |
| Women aged 30–64 | 270.9 million | cervical and breast screening (the guideline age band is 30–65) |

**Supply.** For each of the 8 services there are two supply sets:
- *confirmed*: best evidence is verified or reported.
- *including expected*: also counts norm-based expectations.

Facilities restricted to some groups (868) and AYUSH-only facilities (4,553) are excluded from supply. Each facility is placed in its 1 km cell, moved at most 2 km to the nearest passable cell if it falls on water or outside the friction surface.

**Travel time.** Cost-distance (Dijkstra, `skimage.graph.MCP_Geometric`, 8-connected) over the Malaria Atlas Project 2020 friction surfaces, converted to minutes per cell. There are two modes:
- *motorised*: roads at typical speeds, off-road at walking speed.
- *walking only*.

Travel is confined to India's outline, and cells unreachable over land keep an undefined time rather than a large number. That gives 8 services × 2 modes × 2 scopes = 32 national travel-time surfaces.

**Benchmarks.**

| Services | "Good" threshold | "Limited" threshold | Basis |
|---|---|---|---|
| Most services | 30 min | 60 min | 60-minute access benchmark (Weiss et al. 2020) |
| Emergency, obstetrics | 60 min | 120 min | 2-hour benchmark, Lancet Commission on Global Surgery (2015); caesarean section is a bellwether procedure |

**Measures per area** (H3 resolution-6 hexagons, about 36 km², and districts):
- the women-weighted share within 30, 60 and 120 minutes, and the median travel time.
- **E2SFCA**, which accounts for competition for facilities. For each supply facility *j*, $R_j = 1 / \sum_k P_k\,W(t_{kj})$ over cells *k* within 60 minutes. For each cell *i*, $A_i = \sum_j R_j\,W(t_{ij})$. The weights $W$ are 1.00, 0.68 and 0.22 for 0–15, 15–30 and 30–60 minutes (Luo & Qi 2009). The result is reported as facilities per 10,000 women. Every facility counts as one unit of supply, because there is no capacity data.

**District access class.**
- *Good*: at least 80% of the relevant women live within the good threshold, mirroring the Lancet Commission's 80% coverage target.
- *Poor*: fewer than 50% live within the limited threshold.
- *Limited*: otherwise.

Facilities in neighbouring districts count, because people cross district lines for care.

**When a figure is withheld.** If fewer than 100 facilities nationally have the required information for a service and scope, the combination is marked "not assessed (too little data)" and no figures are shown. This applies to confirmed-only cervical screening (0 facilities) and breast health (2).

Headline results for motorised travel, women within the service's limited threshold:

| Service | Confirmed only | Including expected |
|---|---|---|
| Maternity care (60 min) | 69.7% | 90.4% |
| Obstetrics (120 min) | 78.7% | 89.4% |
| Gynaecology (60 min) | 42.7% | 60.1% |
| Emergency (120 min) | 76.4% | 98.6% |
| Diagnostics (60 min) | 50.6% | 96.1% |
| General care (60 min) | 97.4% | 97.4% |
| Cervical screening (60 min) | not assessed | 93.2% |
| Breast health (60 min) | not assessed | 96.4% |

The gap between the two columns comes mostly from missing information about services. It is not, by itself, a measure of missing care.

## 5. Underserved areas

1. **Candidate cells.** Populated cells (at least 25 relevant women) where the modelled motorised travel time to the service exceeds the limited threshold.
2. **Grouping.** Population-weighted DBSCAN. A cell is a core cell when at least 5,000 relevant women live within 5 km of it; core cells within 5 km of each other join one area, and border cells attach to it.
3. **Labelling.** Low facility numbers alone never make an area "underserved".
   - **Likely data gap** (confirmed-only analysis): at least 50% of the area's women would be within the threshold if norm-expected services exist. The problem may be missing information rather than missing care.
   - **Likely data gap** (mapping): when official counts are loaded, the area's states have fewer than 50% of the relevant public facilities mapped.
   - **Underserved**: otherwise. The women are beyond the threshold even after allowing for expected services.
4. **Confidence.** Likely data gaps are always *medium*. An underserved area is *high* only when official counts show at least 80% of the relevant public facilities mapped in its states, and the gap persists including expected services; otherwise it is *medium*. If official counts are missing, coverage is unknown: the area is then *medium* if the gap persists including expected services and *low* if not. These thresholds (50% and 80%) are set in the shared taxonomy, so the website states the same values the pipeline uses.
5. **For each area:** women affected, mean and maximum travel time, women who cannot reach the service over land, districts and states, the rule that found it, and the nearest facility at each evidence level from its centre.
6. **Display.** Outlines are the union of the area's 1 km cells, closed by 600 m, with holes under 4 km² filled and simplified at 400 m. This is for display only; every figure comes from the cells.

Areas are found for motorised travel only. Results: 8,473 areas across services and scopes. 6,371 are likely data gaps: 2,099 because norm-expected services would reach most of their women, and 4,272 because fewer than half of the relevant public facilities in their states are mapped. 2,102 are labelled underserved, 769 of them with high confidence. Confirmed-only maternity care has 985 areas, 925 of them likely data gaps.

## 6. Data coverage

`hdi.py` extracts the official number of functioning public facilities in each state from *Health Dynamics of India (Infrastructure & Human Resources) 2024–25*, MoHFW (as on 31 March 2025; Tables 1 and 2). The tables are found by their titles, and the extraction stops unless every column adds up to the publication's All India row. Urban and rural facilities are added together, and hospitals that also serve as medical colleges are included (see [data-sources.md](data-sources.md)).

`coverage.py` then divides the facilities CareRoute has mapped by the official count, for each state and each level: sub-centres, PHCs, CHCs, sub-district and district hospitals. Each service is checked against the levels that matter for it:

| Service | Levels compared |
|---|---|
| Maternity | PHCs and CHCs |
| Obstetrics, gynaecology, emergency | CHCs, sub-district and district hospitals |
| Diagnostics | PHCs and CHCs |
| General care, cervical and breast screening | Sub-centres and PHCs |

The ratio for a service is the sum of mapped facilities over the sum of official counts for those levels, capped at 1. An area that spans states uses the women-weighted mean of its states' ratios, and coverage counts as unknown if states with official counts hold less than half of the area's women.

Nationally, about 15% of sub-centres, 44% of PHCs, 56% of CHCs, 36% of sub-district hospitals and 73% of district hospitals are mapped. Only facilities whose level is known are counted: from their names, or from a state's own name for the level where an official source gives it (section 1). Where a state's names are not covered (for example Tamil Nadu's government hospitals), the ratio is too low. The error makes areas more likely to be called data gaps, not underserved. Without the publication, coverage is recorded as unknown, not estimated.

## 7. Validation against road routes

`python -m careroute_pipeline validate-travel` compares the modelled motorised times with OSRM driving routes:

- **Sample.** 50 random usable facilities (seed 20261226). For each, one random populated cell in each of four modelled-time bands. The cell-to-facility route then comes from the public FOSSGIS OSRM server, at one request a second.
- **Exclusions.** Of 200 pairs, 2 were left out because the cell centre was more than 2 km from any road. 198 were compared.

| Measure | Result |
|---|---|
| Rank correlation (Spearman) | 0.90 |
| Linear correlation (Pearson) | 0.85 |
| Median ratio, model ÷ OSRM | 1.24 (interquartile range 0.99–1.65) |
| Pairs within a factor of 1.5 | 64% |
| Same side of the 60-minute benchmark | 83% |

| Modelled band | Pairs | Median model | Median OSRM | Median ratio |
|---|---|---|---|---|
| 5–30 min | 50 | 21.6 min | 18.1 min | 1.02 |
| 30–60 min | 50 | 48.1 min | 40.5 min | 1.21 |
| 60–120 min | 49 | 82.7 min | 60.1 min | 1.37 |
| 120–180 min | 49 | 153.6 min | 97.9 min | 1.51 |

How to read this:
- The model ranks places in much the same order as road routing.
- It is close to OSRM for short trips and increasingly slower for long ones.
- OSRM car times assume free-flowing traffic at typical road speeds, so they are a lower bound on real journeys. A ratio above 1 is expected, and the model is the more conservative of the two.

So the access shares here are unlikely to *overstate* access. For long rural trips the true time probably lies between the two. Per-pair results are in `data/interim/travel_validation.csv`.

## 8. Reproducibility

- **Inputs:** every downloaded file is recorded with its URL, size, SHA-256 checksum and retrieval time in `data/raw/manifest.json`.
- **Parameters:** thresholds, weights and clustering settings are in `taxonomy.json`. They are copied into each analysis run (`analysis_runs.parameters`) and returned by `/api/v1/insights/summary`.
- **Repeatability:** the pipeline is deterministic given the inputs. The validation sample uses a fixed seed.
- **Tests:** 101 pipeline tests cover classification, validation, deduplication, LaQshya parsing and matching, the evidence rules, E2SFCA, clustering, outline smoothing, the run order and the validation summary.

## References

- Weiss, D.J. et al. (2020). Global maps of travel time to healthcare facilities. *Nature Medicine* 26, 1835–1838.
- Meara, J.G. et al. (2015). Global Surgery 2030 (Lancet Commission on Global Surgery). *The Lancet* 386, 569–624.
- Luo, W. & Qi, Y. (2009). An enhanced two-step floating catchment area (E2SFCA) method for measuring spatial accessibility to primary care physicians. *Health & Place* 15, 1100–1107.
- Ministry of Health and Family Welfare (2022). Indian Public Health Standards.
- National Health Systems Resource Centre. LaQshya: Labour Room Quality Improvement Initiative.
- Ester, M. et al. (1996). A density-based algorithm for discovering clusters in large spatial databases with noise (DBSCAN). *KDD-96*.
