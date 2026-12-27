# Data sources

CareRoute uses only data that is openly downloadable or published by the Government of India for public use. Every source below is recorded in the `data_sources` table, together with its licence, attribution and retrieval date. The API serves this list at `GET /api/v1/meta`, and the About page shows it. The download step records each file's URL, size, SHA-256 checksum and retrieval time in `data/raw/manifest.json`.

Nothing in the database is invented. A field the sources do not provide is stored as empty and shown as "Not recorded". A service that no source mentions is shown as "Not verified", never as available or unavailable.

## Sources used

| Code | Source | What CareRoute uses it for | Licence | Retrieved |
|---|---|---|---|---|
| `osm` | OpenStreetMap, Geofabrik India extract (`india-latest.osm.pbf`, 1.7 GB) | Health facilities (138,978 candidate records, which become 121,927 facilities), place names for search, and service tags | ODbL 1.0, "© OpenStreetMap contributors" | 26 Dec 2026 (extract dated 25 Dec 2026) |
| `laqshya` | NHSRC LaQshya certification master data (`LaQshya_Master_data-08-04-2026.pdf`) | **Verified** maternity and obstetric services: certified labour rooms and maternity operation theatres, with certification and expiry dates | Public government publication. No open licence is stated; used with attribution, as approved by the project owner | 26 Dec 2026 (data dated 8 Apr 2026) |
| `iphs_2022` | Indian Public Health Standards 2022 (MoHFW/NHSRC) | Norms only: services that public facilities of each level are **expected** to provide | Public government publication | Read, not downloaded |
| `mohfw_ncd_screening` | MoHFW Operational Guidelines on Prevention, Screening and Control of Common NCDs | Norms only: cervical (VIA) and breast (CBE) screening of women aged 30–65 at PHCs and sub-centres | Public government publication | Read, not downloaded |
| `cag_maharashtra_2024` | CAG of India, Performance Audit on Public Health Infrastructure and Management of Health Services in Maharashtra (Report No. 2 of 2024), Chapter 1, footnote 7 | Only the statement that Maharashtra's Community Health Centres are called Rural Hospitals, used to classify government rural hospitals there as CHCs | Public government publication | 27 Dec 2026 |
| `cag_west_bengal_2024` | CAG of India, Performance Audit on Public Health Infrastructure and Management of Health Services, West Bengal (Report No. 3 of 2024), Chapter 1 | Only the statement that West Bengal's CHCs are known as Rural Hospitals or Block Primary Health Centres, used to classify them as CHCs | Public government publication | 27 Dec 2026 |
| `soi_boundaries` | Survey of India state and district boundaries, compiled by ramSeraph/indian_admin_boundaries (DataMeet community) | State and district outlines, assignment of facilities to areas, and map boundaries | CC0 1.0 (DataMeet and the original source attributed) | 26 Dec 2026 |
| `lgd_boundaries` | Local Government Directory district boundaries (same compilation) | Only to attach official LGD codes to Survey of India districts | CC0 1.0 | 26 Dec 2026 |
| `worldpop` | WorldPop Global2 age and sex structures, India 2020, 1 km, constrained, UN-adjusted (R2025A v1), female bands 0–90+ | Modelled number of women in each 1 km cell for three groups: all women, women aged 15–49, and women aged 30–64 | CC BY 4.0 | 26 Dec 2026 |
| `map_friction` | Malaria Atlas Project 2020 friction surfaces, motorised and walking-only (Weiss et al. 2020) | Travel time from every populated cell to the nearest facility | CC BY 3.0 | 26 Dec 2026 |
| `hdi_2024_25` | Health Dynamics of India (Infrastructure & Human Resources) 2024–25, MoHFW, Tables 1 and 2 (as on 31 March 2025) | Official state counts of functioning public facilities, used only to estimate how completely the map covers them | Public government publication (no open licence stated) | 27 Dec 2026 (downloaded by hand) |

The web map's background tiles come from [OpenFreeMap](https://openfreemap.org/) (Positron style, OpenMapTiles schema, built from OpenStreetMap). The service is free and needs no key. Its attribution appears on every map. Its own boundary lines are removed, and Survey of India boundaries are drawn instead, following the Guidelines on Geospatial Data (DST 2021).

User-facing road routing uses OSRM: the public FOSSGIS servers at `routing.openstreetmap.de` by default (at most one request a second, light use only), or a self-hosted instance (see `infra/osrm/prepare.sh`).

## Sources considered and not used

| Source | Why not |
|---|---|
| ABDM Health Facility Registry (about 5.47 lakh facilities) | Bulk and API access is limited to approved ABDM integrators. CareRoute does not work around access restrictions. |
| National Health Resource Repository | No open bulk download. |
| data.gov.in facility datasets | Most are older copies of the directories already imported into OpenStreetMap, and an API key is needed. The project owner chose not to use a key. |
| Kayakalp, NQAS and other certification lists | Not published as a machine-readable national list during this project. They could be added as further sources of verified evidence. |

The Stage 1 feasibility report ([research/stage-1-feasibility-report.md](research/stage-1-feasibility-report.md)) records the full survey and the access attempts made.

## How OpenStreetMap records are filtered

Every object tagged `healthcare=*` or `amenity=hospital|clinic|doctors|nursing_home|health_post` is extracted. Which of them count as facilities, and of what kind, is decided in `pipeline/careroute_pipeline/normalize.py`, which has its own tests. Of the 138,978 candidates, these were excluded, with each reason counted in `data/interim/facilities_summary.json`:

- Pharmacies (5,248), dental practices (3,699), alternative-medicine-only records (1,720), blood banks and donation points (340), hospices (339) and other services outside the project's scope.
- Records without a name (3,006). A facility a person cannot identify cannot be recommended.
- Disused facilities (7), and records outside India's boundary (146).

AYUSH-only facilities stay in the database and are shown to users, but are left out of the accessibility analysis and recommendations, because the services analysed are allopathic. Facilities restricted to particular groups (ESIC, armed forces, railway, CGHS, police) are listed with an eligibility note. They are never put forward as a recommended option and are not counted as supply in the analysis.

## Manual step: Health Dynamics of India 2024–25

The data-coverage check compares mapped public facilities with official counts. The official counts come from *Health Dynamics of India (Infrastructure & Human Resources) 2024–25* (Statistics Division, MoHFW; data as on 31 March 2025). MoHFW's website does not serve its document list to automated clients, and CareRoute does not bypass that. The PDF therefore has to be downloaded by hand:

1. In a browser, open the MoHFW website (mohfw.gov.in), go to the statistics or documents section, and download *Health Dynamics of India (Infrastructure & Human Resources)*. The 2024–25 edition is 331 pages.
2. Save it in `data/raw/hdi/` as the only PDF there. The file name does not matter.
3. Run `python -m careroute_pipeline hdi` (it is also part of `all`). It finds two tables by their titles:
   - *Table 1, Number of Sub-Centres, PHCs, CHCs functioning in rural & urban areas* (printed page 137), and
   - *Table 2, Number of Sub Divisional Hospital, District Hospital & Medical Colleges functioning* (printed page 138).

   It stops with an error unless each table lists consecutive rows and every column adds up to the table's own All India row. It writes `data/interim/hdi_state_counts.csv` with the columns `state, category, official_count, table_ref, as_on, edition`. `table_ref` gives the table, the page and the columns added together, for example `Table 1, p. 137: rural 11068 + urban 18`, so every number can be checked against the PDF.
4. Re-run `python -m careroute_pipeline clusters` and `python -m careroute_pipeline load`.

How the publication's columns are combined:

| CareRoute level | Official count |
|---|---|
| Sub-centre | rural + urban sub-centres (Table 1) |
| PHC | rural + urban PHCs (Table 1) |
| CHC | rural + urban CHCs (Table 1) |
| Sub-district hospital | standalone SDH + SDH functioning as a medical college (Table 2) |
| District hospital | standalone DH + DH functioning as a medical college (Table 2). Standalone medical colleges are not counted. |

Urban facilities are included because OpenStreetMap and the directories it imported do not separate urban from rural facilities. National totals as on 31 March 2025 are 176,021 sub-centres, 32,411 PHCs, 6,492 CHCs, 1,411 sub-district hospitals and 804 district hospitals.

Without the PDF, the `hdi` step only logs a warning and removes any counts extracted earlier. The Insights page then says that data coverage has not been assessed, and every underserved area gets at most "medium" confidence, because missing map data cannot be ruled out.

## Refreshing the data

```bash
cd pipeline
python -m careroute_pipeline download            # all sources; --only osm laqshya ... for some
python -m careroute_pipeline all                 # every step after download, then load into PostGIS
```

OpenStreetMap changes daily, and LaQshya certificates expire after three years. A refresh is needed to keep facility details and verified services current: of 2,173 LaQshya rows, only 446 certificates were still valid on 27 Dec 2026. Each facility page shows when its record was last edited in the source and when it was loaded.
