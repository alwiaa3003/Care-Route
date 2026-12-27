import pg from "pg";

export type Db = pg.Pool;

// DATE columns stay as "YYYY-MM-DD" strings: parsing them as local-midnight Date objects shifts the day
// when the server's time zone is ahead of UTC (as in India).
pg.types.setTypeParser(pg.types.builtins.DATE, (v: string) => v);

export function createPool(connectionString: string): Db {
  return new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // Bound every query so a slow request cannot hold a connection indefinitely.
    options: "-c statement_timeout=15000",
    application_name: "careroute-api",
  });
}
