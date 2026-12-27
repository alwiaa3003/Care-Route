# CareRoute API

Base path: `/api/v1`. The API serves JSON, plus Mapbox Vector Tiles under `/tiles`. It has no accounts, sessions or cookies, and no endpoint writes data. Request schemas are shared Zod schemas in `packages/shared/src/api.ts`, and response types are the TypeScript interfaces in the same file.

## Conventions

**Validation.** Every query string and body is validated. Unknown enum values, out-of-range numbers and malformed bounding boxes are rejected before any database work. Bodies are limited to 10 KB.

**Errors** always have the same shape:

```json
{ "error": { "code": "invalid_request", "message": "The request is invalid.",
             "details": [{ "path": "lat", "message": "Too big: expected number to be <=90" }] } }
```

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_request` | A parameter failed validation (`details` lists which) |
| 400 | `invalid_json` | The body is not JSON |
| 400 | `invalid_tile`, `zoom_too_low`, `bbox_too_large` | A tile is out of range, a layer is asked for below its minimum zoom, or a hexagon request covers too large an area |
| 404 | `not_found` | Unknown facility or endpoint |
| 413 | `payload_too_large` | The body is over 10 KB |
| 429 | `rate_limited` | Too many requests (see below) |
| 500 | `internal_error` | A server fault. Details are logged and never returned. |

**Rate limits** are counted per client address over one minute, and every response carries standard `RateLimit` headers:

| Scope | Default | Variable |
|---|---|---|
| All JSON endpoints | 300 per minute | `RATE_LIMIT_PER_MIN` |
| `/tiles/*` | 8 × the JSON limit | none (derived) |
| `/recommendations`, `/routes`, `/routes/compare` (in addition to the general limit) | 30 per minute | `ROUTING_RATE_LIMIT_PER_MIN` |

Behind a reverse proxy, set `TRUST_PROXY` to the number of proxies so the limits see real client addresses.

**Caching.** Reference data is sent with `Cache-Control: public` for between 5 minutes and 1 day. Endpoints that receive a location (`/recommendations` and `/routes*`) send `Cache-Control: no-store`.

**Privacy.** Request logs record method, path and status only: no query strings, bodies or client addresses. A location sent to the routing endpoints is used for that request and not stored. With the public FOSSGIS router, the origin is rounded to 3 decimal places (about 100 m) before it is sent.

**Codes** used in parameters:

- `service`: `general_care`, `gynaecology`, `maternity`, `obstetrics`, `diagnostics`, `cervical_screening`, `breast_health`, `emergency`
- `category`: `district_hospital`, `sub_district_hospital`, `chc`, `phc`, `sub_centre`, `hospital`, `medical_college`, `maternity_home`, `clinic`, `diagnostic_centre`, `other`
- Evidence levels: `verified` > `reported` > `expected` > `unknown`
- Analysis `mode`: `motorised`, `walking`. Routing `mode`: `driving`, `walking`.
- `scope`: `confirmed` (verified or reported only) or `including_expected` (adds services expected under national norms)

## Reference data

### `GET /health`
`{"status":"ok","database":"ok","routing":"FOSSGIS OSRM (routing.openstreetmap.de)"}`. If the database is unreachable it returns 503 with `status: "degraded"`. Not cached.

### `GET /meta`
Taxonomy (services, categories, evidence levels with descriptions), emergency numbers, every data source with its licence, attribution and retrieval date, the current analysis run, and the facility count with its load time. `analysis.officialCounts` names the official counts the facility map was checked against (for example `"Health Dynamics of India 2024-25, MoHFW"`), or is `null` if the run had none.

### `GET /meta/states`, `GET /meta/districts?state={id}`
States (id, name, LGD code) and districts (id, name, state id).

### `GET /boundaries/states`, `GET /boundaries/districts?state={id}`
GeoJSON FeatureCollections of Survey of India boundaries, simplified for display (about 210 KB and 680 KB gzipped). They are cached for a day and warmed when the server starts.

## Facilities

### `GET /facilities`
| Parameter | Type | Notes |
|---|---|---|
| `bbox` | `minLon,minLat,maxLon,maxLat` | optional |
| `category` | comma-separated categories | optional |
| `service` | service code | adds that service's best evidence to each item |
| `minEvidence` | `verified` \| `reported` \| `expected` | requires `service` |
| `ownership` | comma-separated `public,private,charitable,unknown` | optional |
| `state`, `district` | ids | optional |
| `q` | 2–100 characters | name search (trigram) |
| `limit` | 1–5000, default 500 | |
| `cursor` | the `nextCursor` from the previous page | keyset pagination |

Returns `{ items: FacilitySummary[], nextCursor }`. Each summary has id, name, category, ownership, position, district, state, the best evidence level per service, and completeness.

### `GET /facilities/{id}`
`FacilityDetail`: the summary plus address, PIN code, phone, email, website, opening hours, position accuracy and quality flags. It also includes, for each service, every claim with its source, date and validity (`serviceEvidence`), LaQshya certifications (`verifications`), and the source records (`sources`, such as `n7081842683`, an OSM node) with their licence and last edit date. Returns 404 for an unknown id.

### `GET /places?q={text}&limit={1-20}`
Towns, villages and localities from OpenStreetMap matching the text, with district and state. The web app uses it to set a starting point.

## Recommendations and routing

### `POST /recommendations`
```json
{ "lat": 26.9124, "lon": 75.7873, "service": "maternity", "mode": "driving" }
```
Returns `{ service, mode, routing: { provider, available, message }, recommended[], others[], notes[], emergency }`.

- **Candidates:** the nearest facilities within 150 km in a straight line at each evidence level for the service (up to 6 verified, 10 reported and 10 expected). AYUSH-only facilities, and services a source reports as unavailable, are excluded.
- **Travel:** one road-routing table request. If routing is unavailable, every option carries a labelled straight-line estimate (`method: "straight_line_estimate"`: straight-line distance × 1.4 at 30 km/h driving or 4.5 km/h walking), and `routing.message` says so.
- **`recommended`** is the Pareto frontier over evidence strength and travel time. An option is listed unless another is at least as well evidenced and at least as quick. There is no score. Facilities with restricted eligibility are never on the frontier.
- **`others`** holds up to 10 more options, each saying why it was not put forward.
- Each option has `reasons[]` with a `type` (`service_evidence`, `travel`, `tradeoff`, `missing_information`, `eligibility`, `limitation`) and plain-language `text`.
- `emergency: true` for the emergency service. The web app then shows the call-112/108 card before any facility.

### `POST /routes`
```json
{ "fromLat": 26.9124, "fromLon": 75.7873, "facilityId": "…uuid…", "mode": "driving" }
```
Returns `{ facilityId, mode, travel, geometry, provider, message }`. `geometry` is a GeoJSON LineString, or `null` with an explanatory `message` when no road route is available.

### `POST /routes/compare`
`{ fromLat, fromLon, facilityIds: [1–3 uuids], mode }` returns an array of route results in the same order.

## Insights

All insight endpoints read the current analysis run. Parameters default to `service=maternity&mode=motorised&scope=confirmed`.

| Endpoint | Returns |
|---|---|
| `GET /insights/summary?state=&district=&category=` | Facility totals: all, with any women's-service evidence, with a verified service, with a phone number. Counts by category and ownership, verified, reported and expected counts per service, median record completeness, and the current analysis run. |
| `GET /insights/national?service=&mode=&scope=` | National rows: women in the target group, supply facilities, whether the combination can be assessed (and why not), shares within 30, 60 and 120 minutes, and median minutes |
| `GET /insights/states?service=&mode=&scope=` | Per state: women, shares within the service's two thresholds, and the number of districts in each access class |
| `GET /insights/districts?service=&mode=&scope=&state=` | Per district: women, shares, median minutes, E2SFCA, facility count, access class, and an explanation object with the rule applied |
| `GET /insights/access-grid?bbox=&service=&mode=&scope=` | H3 resolution-6 hexagons in the box as GeoJSON (box at most 36 square degrees, otherwise `bbox_too_large`) |
| `GET /insights/clusters?service=&mode=&scope=&state=` | Underserved and data-gap areas as GeoJSON points at their centroids, with label, confidence, women affected, mean and maximum minutes, states, districts, explanation and nearest facility at each evidence level. Outlines come from `/tiles/clusters`. |
| `GET /insights/coverage` | Mapped public facilities by state and level, with the official count, the coverage ratio and `officialSource` (edition, reference date, table, page and the columns added). The official fields are `null` when Health Dynamics of India has not been loaded |

## Vector tiles

`GET /tiles/{layer}/{z}/{x}/{y}.mvt` returns `application/vnd.mapbox-vector-tile`, gzip-compressed, cached for an hour, and also cached in memory on the server. An empty tile is a 200 response with no body.

| Layer | Min zoom | Query | Tile layers and properties |
|---|---|---|---|
| `facilities` | 0 | `service`, `minEvidence`, `category` (as for `/facilities`) | Below zoom 9: `facility_clusters` grid groups with `count` and `best_rank` (0–3). From zoom 9: `facilities` points with `id, name, category, ownership, evidence`. |
| `clusters` | 0 | `service`, `mode`, `scope` | `clusters` polygons (simplified for the zoom) with `id, label, confidence, women` |
| `access` | 6 | `service`, `mode`, `scope` | `access` hexagons with `h3, women, minutes_median, share_within_30/60/120, e2sfca_per_10k, access_class` |

## Running it

```bash
npm run dev:api              # tsx watch, port API_PORT (default 4000)
npm run build -w @careroute/api && npm start -w @careroute/api
```

The full environment is listed in `.env.example`. `DATABASE_URL` is required. If the environment is invalid, the server refuses to start and names the offending variables without printing their values.
