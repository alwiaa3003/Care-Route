import { pino, type DestinationStream, type Logger } from "pino";

/**
 * Logs never contain request bodies, query strings, IP addresses or credentials: user locations are
 * sent only in POST bodies, and search text can itself be a location.
 */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: {
      paths: ["req.headers.cookie", "req.headers.authorization", "req.body", "body", "*.password", "*.connectionString"],
      remove: true,
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

/** Path without the query string, for request logs. */
export function pathOnly(url: string | undefined): string {
  if (!url) return "";
  const i = url.indexOf("?");
  return i === -1 ? url : url.slice(0, i);
}
