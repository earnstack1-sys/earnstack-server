import type { ErrorRequestHandler } from "express";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/ApiError.js";
import { env } from "../config/env.js";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const knownError = error instanceof ApiError;
  const parserError = error as { status?: unknown; type?: unknown };
  const parserStatus = typeof parserError?.status === "number" && parserError.status >= 400 && parserError.status < 500
    ? parserError.status
    : undefined;
  const statusCode = knownError ? error.statusCode : parserStatus ?? 500;
  if (statusCode >= 500) {
    logger.error({ err: error, requestId: req.requestId, method: req.method, path: req.path }, "Request failed");
  }

  res.status(statusCode).json({
    error: {
      code: knownError ? error.code ?? "REQUEST_ERROR" : statusCode === 413 ? "REQUEST_BODY_TOO_LARGE" : statusCode === 400 ? "INVALID_REQUEST_BODY" : "INTERNAL_SERVER_ERROR",
      message: knownError ? error.message : statusCode === 413 ? "The request body is too large. Reduce the attachment size and try again." : statusCode === 400 ? "The request body is invalid. Check the submitted invoice data and try again." : env.NODE_ENV !== "production" && error instanceof Error ? error.message : "An unexpected error occurred",
      requestId: req.requestId,
    },
  });
};
