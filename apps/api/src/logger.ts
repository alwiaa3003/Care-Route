import { pino, type DestinationStream, type Logger } from "pino";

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

export function pathOnly(url: string | undefined): string {
  if (!url) return "";
  const i = url.indexOf("?");
  return i === -1 ? url : url.slice(0, i);
}
