import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { createLogger } from "./logger.js";
import { boundaries } from "./repos/insights.js";
import { TravelService, createRoutingProvider } from "./routing/index.js";

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const db = createPool(config.DATABASE_URL);
const travel = new TravelService(createRoutingProvider(config));
const app = createApp({ db, travel, config, logger });

const server = app.listen(config.API_PORT, () => {
  logger.info({ port: config.API_PORT, routing: travel.providerName }, "CareRoute API listening");
  // Simplifying ~770 boundary polygons takes a few seconds; do it once up front instead of on a user's request.
  Promise.all([boundaries(db, "states"), boundaries(db, "districts")]).catch((err: unknown) =>
    logger.warn({ err }, "could not pre-build boundary GeoJSON"),
  );
});

const shutdown = (signal: string) => {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void db.end().then(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
