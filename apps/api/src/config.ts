import { z } from "zod";

const csv = z
  .string()
  .transform((s) => s.split(",").map((v) => v.trim()).filter(Boolean));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: csv.default(["http://localhost:5173"]),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Number of reverse proxies in front of the API (for client IPs used by rate limiting). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(10_000).default(300),
  ROUTING_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1_000).default(30),
  ROUTING_PROVIDER: z.enum(["selfhosted", "fossgis", "none"]).default("fossgis"),
  OSRM_CAR_URL: z.string().url().default("https://routing.openstreetmap.de/routed-car"),
  OSRM_FOOT_URL: z.string().url().default("https://routing.openstreetmap.de/routed-foot"),
  ROUTING_USER_AGENT: z.string().min(5).default("CareRoute/0.1 (open-source healthcare accessibility project)"),
  ROUTING_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Name the invalid variables without echoing their values (which may be secrets).
    const vars = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(", ");
    throw new Error(`Invalid or missing environment variables: ${vars}`);
  }
  return parsed.data;
}
