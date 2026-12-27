// Create the test database named by TEST_DATABASE_URL (if missing) and apply every migration to it.
// Used by the API integration tests; never touches DATABASE_URL.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";

config({ path: ".env", quiet: true });
const raw = process.env.TEST_DATABASE_URL;
if (!raw) {
  console.error("TEST_DATABASE_URL is not set (see .env.example)");
  process.exit(1);
}
const url = new URL(raw);
const dbName = decodeURIComponent(url.pathname.slice(1));
if (!/^[a-z0-9_]+$/.test(dbName) || !dbName.includes("test")) {
  console.error(`Refusing to use "${dbName}" as a test database: the name must contain "test".`);
  process.exit(1);
}

const admin = new URL(url);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
if (!rowCount) {
  await client.query(`CREATE DATABASE "${dbName}"`);
  console.log(`created database ${dbName}`);
}
await client.end();

// The package's exports map hides its bin file from require.resolve, so use the hoisted path.
const cli = fileURLToPath(new URL("../node_modules/node-pg-migrate/bin/node-pg-migrate.js", import.meta.url));
const result = spawnSync(
  process.execPath,
  [cli, "up", "-m", "db/migrations", "--migration-file-language", "sql", "-d", "TEST_DATABASE_URL"],
  { stdio: "inherit", env: process.env },
);
process.exit(result.status ?? 1);
