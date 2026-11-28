import cors from "cors";
import express, { type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import pinoHttp from "pino-http";
import { corsOrigins, env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { apiRouter } from "./routes/index.js";
import { publicDeveloperApiRouter } from "./routes/developer-api.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";

export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", env.NODE_ENV === "production" ? 1 : false);
app.use(helmet());
function isLocalExpoDevelopmentOrigin(origin: string): boolean {
  if (env.NODE_ENV !== "development") return false;
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol !== "http:" ||
      !["8081", "8082", "19000", "19001", "19002", "19006"].includes(
        parsed.port,
      )
    )
      return false;
    const host = parsed.hostname.toLowerCase();
    if (["localhost", "127.0.0.1", "::1"].includes(host)) return true;
    const ipv4 = host.split(".").map(Number);
    if (
      ipv4.length !== 4 ||
      ipv4.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    )
      return false;
    return (
      ipv4[0] === 10 ||
      (ipv4[0] === 192 && ipv4[1] === 168) ||
      (ipv4[0] === 172 && ipv4[1]! >= 16 && ipv4[1]! <= 31)
    );
  } catch {
    return false;
  }
}
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || corsOrigins.includes(origin)) return callback(null, true);
      if (isLocalExpoDevelopmentOrigin(origin)) return callback(null, true);
      try {
        const parsed = new URL(origin);
        const allowedStoreOrigin =
          parsed.protocol === "https:" &&
          parsed.hostname.endsWith(`.${env.STORE_BASE_DOMAIN}`) &&
          /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
            parsed.hostname.slice(0, -(env.STORE_BASE_DOMAIN.length + 1)),
          );
        if (allowedStoreOrigin) return callback(null, true);
      } catch {
        return callback(null, false);
      }
      return callback(null, false);
    },
    credentials: true,
  }),
);
app.use((req, res, next) => {
  const requestId = req.header("x-request-id")?.slice(0, 128) || randomUUID();
  req.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  next();
});
const createHttpLogger = pinoHttp as unknown as (options: {
  logger: typeof logger;
  autoLogging: { ignore: (req: { url?: string }) => boolean };
}) => RequestHandler;
app.use(
  createHttpLogger({
    logger,
    autoLogging: { ignore: (req) => req.url === "/api/v1/health" },
  }),
);
app.use(
  express.json({
    limit: env.REQUEST_BODY_LIMIT,
    verify(req, _res, buffer) {
      (req as import("express").Request).rawBody = Buffer.from(buffer);
    },
  }),
);
app.use(express.urlencoded({ extended: false, limit: env.REQUEST_BODY_LIMIT }));
app.use(
  "/api/v1",
  rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      const message = "Too many requests were made. Wait a moment, then try again.";
      res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message,
        requestId: req.requestId,
        error: { code: "RATE_LIMITED", message, requestId: req.requestId },
      });
    },
  }),
);
app.use("/v1", publicDeveloperApiRouter);
app.use("/api/admin", adminRouter);
app.use("/api/v1", apiRouter);
app.use(notFound);
app.use(errorHandler);
