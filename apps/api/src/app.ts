import compression from "compression";
import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { errorHandler, notFoundHandler } from "./errors.js";
import { pathOnly } from "./logger.js";
import type { TravelService } from "./routing/index.js";
import { apiRouter } from "./routes/api.js";
import { tilesRouter } from "./routes/tiles.js";

export interface AppDeps {
  db: Db;
  travel: TravelService;
  config: Pick<Config, "CORS_ORIGIN" | "TRUST_PROXY" | "RATE_LIMIT_PER_MIN" | "ROUTING_RATE_LIMIT_PER_MIN">;
  logger: Logger;
}

const limiter = (perMinute: number, message: string): RequestHandler =>
  rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: "rate_limited", message } });
    },
  });

export function createApp({ db, travel, config, logger }: AppDeps): Express {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);
  app.disable("x-powered-by");

  app.use(
    pinoHttp({
      logger,
      // No query strings, bodies or client addresses in logs.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, path: pathOnly(req.url) }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => (req.url ?? "").startsWith("/api/v1/tiles/") || req.url === "/api/v1/health" },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGIN, methods: ["GET", "POST"], maxAge: 600 }));
  app.use(
    compression({
      // Vector tiles are uncompressed protobuf and shrink well; the default filter skips their type.
      filter: (req, res) =>
        String(res.getHeader("Content-Type") ?? "").startsWith("application/vnd.mapbox-vector-tile") ||
        compression.filter(req, res),
    }),
  );
  app.use(express.json({ limit: "10kb" }));

  // Map tiles are requested in bursts while panning, so they get their own, larger allowance.
  app.use("/api/v1/tiles", limiter(config.RATE_LIMIT_PER_MIN * 8, "Too many map requests. Please wait a moment."), tilesRouter(db));
  app.use("/api/v1", limiter(config.RATE_LIMIT_PER_MIN, "Too many requests. Please wait a minute and try again."));
  const routingLimiter = limiter(
    config.ROUTING_RATE_LIMIT_PER_MIN,
    "Too many route requests. Please wait a minute and try again.",
  );
  app.use("/api/v1", apiRouter(db, travel, routingLimiter));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
