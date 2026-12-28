# CareRoute

**Live site: https://careroute-india.onrender.com** (the first visit can take about a minute while the free server wakes up)

CareRoute helps women in India find healthcare, and shows where access to it is missing. It has two parts:

- **Explore Healthcare.** Search for maternity care, gynaecology, obstetrics, diagnostics, cervical or breast screening, emergency or general care near a place or your location. CareRoute shows a few options with road travel times and says how strong the evidence is that each facility offers the service. There is no "best" score: a closer facility may have weaker confirmation than one farther away.
- **Accessibility Insights.** A national analysis of how far women live from each service, by state, district and 36 km² hexagon. It identifies areas where many women live beyond the travel benchmark, and separates real gaps from places where information is simply missing.

All data is open or published by the Government of India: 121,927 facilities from OpenStreetMap, NHSRC LaQshya certifications, WorldPop population estimates, Malaria Atlas Project travel-friction surfaces and Survey of India boundaries. Nothing is invented. Unknown details are shown as unknown, and an unconfirmed service is shown as "Not verified".

> CareRoute is an information tool, not medical advice. In an emergency, call **112** or **108**.

## Stack

React 19, TypeScript, Vite, MapLibre GL, Recharts and TanStack Query in the web app; Node 22, Express 5 and Zod in the API; PostgreSQL 17 with PostGIS 3.5; and a Python 3.11+ pipeline (pandas, GeoPandas, rasterio, scikit-image, scikit-learn, pyosmium and H3). Routing uses OSRM. Tests use Vitest, React Testing Library, Supertest and pytest.

## Getting started

**Prerequisites:** Node.js 22.12 or later, Python 3.11 or later, and Docker (Docker Desktop on Windows or macOS). The full data download is about 2.3 GB.

```bash
# 1. Configuration: copy, then set a strong POSTGRES_PASSWORD (and the same password in both URLs)
cp .env.example .env

# 2. Database
npm install
npm run db:up                  # PostGIS 17-3.5 in Docker, port 5433
npm run db:migrate

# 3. Data pipeline (Python)
python -m venv pipeline/.venv
pipeline/.venv/Scripts/activate        # Windows; on macOS/Linux: source pipeline/.venv/bin/activate
pip install -e "pipeline[dev]"
cd pipeline
python -m careroute_pipeline download  # about 2.3 GB; records checksums in data/raw/manifest.json
python -m careroute_pipeline all       # roughly 30-60 minutes on a laptop; ends by loading PostGIS
cd ..

# 4. Run
npm run build -w @careroute/shared
npm run dev:api                # http://localhost:4000/api/v1/health
npm run dev:web                # http://localhost:5173
```

One source has to be downloaded by hand: *Health Dynamics of India (Infrastructure & Human Resources)*, MoHFW (2024–25 edition in use), used to check how completely the map covers public facilities. Get it in a browser from the statistics or documents section of mohfw.gov.in, save it as the only PDF in `data/raw/hdi/`, and run `python -m careroute_pipeline hdi`. The app works without it and says that coverage has not been assessed.

**Routing** uses the public FOSSGIS OSRM servers by default (`ROUTING_PROVIDER=fossgis`): light use only, one request a second, queued by the API. Set `ROUTING_PROVIDER=none` to work offline with labelled straight-line estimates. For heavier use, self-host OSRM with `bash infra/osrm/prepare.sh` (add `car` or `foot` for one profile) and `ROUTING_PROVIDER=selfhosted`. It needs Docker and the extract from `python -m careroute_pipeline download --only osm`. All-India preprocessing needs roughly 10-16 GB of memory for the car profile and more for foot, about 10-15 GB of disk per profile, and an hour or more per profile. Then start the routers with `docker compose --env-file .env -f infra/docker-compose.yml --profile routing up -d` and set `OSRM_CAR_URL=http://localhost:5001` and `OSRM_FOOT_URL=http://localhost:5002`.

## Deploying for free

The online copy uses Neon Free for the database and Render Free for the API and the site, both in Singapore. `render.yaml` describes the two Render services.

1. On Neon, create a project with Postgres 17 in Singapore. Copy the direct connection string (connection pooling off) into `.env` as `DEPLOY_DATABASE_URL`.
2. Run `npm run deploy:db`. It makes a smaller copy of the local database (about 810 MB, with slightly simplified state and district boundaries), uploads it, and checks that the row counts match. It stops if the online database already has tables.
3. On Render, choose New > Blueprint, select this repository, and paste the same connection string as `DATABASE_URL`.

Render redeploys on every push to `main`. The free API sleeps after 15 minutes without visitors, so the next visit can take about a minute. If Render gives a service a different address from the one in `render.yaml`, update `CORS_ORIGIN` and `VITE_API_BASE` to match.

## Checks

```bash
npm run lint                   # ESLint (TypeScript and React hooks rules)
npm run typecheck              # shared, API and web
npm test                       # shared (10), API (45, against TEST_DATABASE_URL), web (50)
npm run build                  # shared, API and web production builds
npm run db:migrate:test        # create and migrate the test database used by the API tests

cd pipeline
python -m pytest               # 122 tests
python -m pyflakes careroute_pipeline tests
python -m careroute_pipeline validate-travel   # optional: compare modelled travel times with OSRM routes
```

The API tests run against a separate database whose name must contain `test`. They load their own small fixture and never touch `DATABASE_URL`.

## Repository layout

```
apps/api/          Express API (routes, SQL repositories, recommendation service, OSRM adapter)
apps/web/          React web app (Explore, Insights, facility pages, About)
packages/shared/   Taxonomy, request schemas and response types shared by API and web
pipeline/          Python data pipeline and its tests
db/migrations/     SQL migrations
scripts/           Test database setup and online database upload
render.yaml        Render services for the online copy
infra/             docker-compose for PostGIS and optional OSRM; OSRM preparation script
data/              Downloads and pipeline outputs (git-ignored, reproducible)
```

## Privacy and safety

- **No accounts, tracking or analytics.** The app has no login and sets no cookies.
- **Location** is requested only after an explanation and the user's agreement. It is held in the page's memory, sent only in request bodies, and never stored, logged or put in a URL. With the public router, the origin is rounded to about 100 m before it leaves the API.
- **Server logs** record method, path and status only.
- **Input validation** on every endpoint. Rate limits apply per minute, with stricter limits for routing. Security headers come from helmet, and CORS is restricted to configured origins.
- **Secrets** live only in `.env` (git-ignored). The web app holds no keys: the basemap and routing need none.
- **Emergency first:** emergency numbers are on every page, and emergency searches show "call 112 or 108" before any facility.

## Data licences

Facility data © OpenStreetMap contributors, under the ODbL 1.0. Derived analysis is released under the same licence. Population: WorldPop (CC BY 4.0). Travel friction: Malaria Atlas Project (CC BY 3.0). Boundaries: Survey of India, via DataMeet (CC0). Certifications: NHSRC LaQshya, a public government publication used with attribution. Basemap: OpenFreeMap and OpenMapTiles. Full attributions are on the site's About page.

The code is not yet published under an open-source licence (`UNLICENSED` in package.json). Choosing one is a decision for the project owner.
