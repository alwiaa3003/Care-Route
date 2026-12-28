import { spawnSync } from "node:child_process";
import { config } from "dotenv";

config({ path: ".env", quiet: true });

const CONTAINER = "careroute-db";
const SLIM_DB = "careroute_deploy";
const MAX_MB = 900;
const BOUNDARY_TOLERANCE_DEG = 0.0005;
const SIMPLER_GEOM = `ST_Multi(ST_CollectionExtract(ST_MakeValid(
  ST_SimplifyPreserveTopology(geom, ${BOUNDARY_TOLERANCE_DEG})), 3))`;
const target = process.env.DEPLOY_DATABASE_URL;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(script, input) {
  const result = spawnSync("docker", ["exec", "-i", "-e", "DEPLOY_DATABASE_URL", CONTAINER, "bash", "-ec", script], {
    input,
    encoding: "utf8",
    env: process.env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  if (result.error) fail(`Could not run docker: ${result.error.message}`);
  if (result.status !== 0) fail("Stopped: the step above failed.");
  return result.stdout.trim();
}

const PSQL = "psql -X -q -At -v ON_ERROR_STOP=1";
const source = (sql) => run(`${PSQL} -U "$POSTGRES_USER" -d "$POSTGRES_DB"`, sql);
const slim = (sql) => run(`${PSQL} -U "$POSTGRES_USER" -d ${SLIM_DB}`, sql);
const online = (sql) => run(`${PSQL} -d "$DEPLOY_DATABASE_URL"`, sql);

const COUNTS = `
  SELECT c.relname || '=' ||
         (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> 'spatial_ref_sys'
   ORDER BY 1;`;

if (target) {
  let url;
  try {
    url = new URL(target);
  } catch {
    fail("DEPLOY_DATABASE_URL is not a valid connection string.");
  }
  if (url.hostname.includes("-pooler")) {
    fail("DEPLOY_DATABASE_URL is a pooled address. In Neon, turn off connection pooling and copy the direct one.");
  }
  if (["localhost", "127.0.0.1"].includes(url.hostname)) fail("DEPLOY_DATABASE_URL must point to the online database.");
  const existing = Number(
    online("SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys';"),
  );
  if (existing > 0) fail(`The online database already has ${existing} tables. Nothing was changed.`);
}

console.log("Copying the local database");
run(`
  dropdb --if-exists -U "$POSTGRES_USER" ${SLIM_DB}
  createdb -U "$POSTGRES_USER" -T template0 ${SLIM_DB}
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z1 -O -x -e postgis -e pg_trgm \\
    -N tiger -N tiger_data -N topology -f /tmp/careroute-copy.dump
  pg_restore -U "$POSTGRES_USER" -d ${SLIM_DB} -j 4 --exit-on-error /tmp/careroute-copy.dump
  rm /tmp/careroute-copy.dump`);

console.log("Simplifying the boundary shapes");
slim(`
  UPDATE states SET geom = ${SIMPLER_GEOM};
  UPDATE districts SET geom = ${SIMPLER_GEOM};
  VACUUM FULL states;
  VACUUM FULL districts;`);

const expected = source(COUNTS);
if (slim(COUNTS) !== expected) fail("The copy does not have the same rows as the local database.");
const sizeMb = Number(slim("SELECT round(pg_database_size(current_database()) / 1e6);"));
console.log(`Copy is ${sizeMb} MB with the same row counts as the local database`);
if (sizeMb > MAX_MB) fail(`The copy is over ${MAX_MB} MB, too close to the 1 GB free limit.`);

if (!target) {
  console.log("DEPLOY_DATABASE_URL is not set in .env, so nothing was uploaded.");
  process.exit(0);
}

console.log("Uploading to the online database");
run(`
  pg_dump -U "$POSTGRES_USER" -d ${SLIM_DB} -Fc -O -x -f /tmp/careroute-deploy.dump
  pg_restore -d "$DEPLOY_DATABASE_URL" -O -x --single-transaction --exit-on-error /tmp/careroute-deploy.dump
  rm /tmp/careroute-deploy.dump
  dropdb -U "$POSTGRES_USER" ${SLIM_DB}`);
online("ANALYZE;");
if (online(COUNTS) !== expected) fail("The online database does not have the same rows as the local database.");
console.log(`Done. Online database is ${online("SELECT round(pg_database_size(current_database()) / 1e6);")} MB.`);
