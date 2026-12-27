import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ApiErrorBody } from "@careroute/shared";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource"): HttpError => new HttpError(404, "not_found", `${what} not found`);

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, "not_found", "No such endpoint"));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let status = 500;
  let body: ApiErrorBody = { error: { code: "internal_error", message: "Something went wrong on our side." } };
  if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: "invalid_request",
        message: "The request is invalid.",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    };
  } else if (err instanceof HttpError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } };
  } else if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
    status = 400;
    body = { error: { code: "invalid_json", message: "The request body is not valid JSON." } };
  } else if (err && typeof err === "object" && "type" in err && err.type === "entity.too.large") {
    status = 413;
    body = { error: { code: "payload_too_large", message: "The request body is too large." } };
  }
  if (status >= 500) req.log?.error({ err }, "request failed");
  res.status(status).json(body);
};
