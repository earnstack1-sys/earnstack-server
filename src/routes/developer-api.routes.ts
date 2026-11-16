import { Router, type ErrorRequestHandler, type Request, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  getPublicBusiness,
  getPublicInventory,
  getPublicProduct,
  listPublicCustomers,
  listPublicInventory,
  listPublicProducts,
  testDeveloperApiConnection,
} from "../controllers/public-developer-api.controller.js";
import {
  earnPublicCashback as earnCashback,
  getPublicCashbackBalance as getCashbackBalance,
  listPublicCashbackTransactions as listCashbackTransactions,
  redeemPublicCashback as redeemCashback,
} from "../controllers/public-developer-api-cashback.controller.js";
import {
  archiveDeveloperApiKey,
  createDeveloperApiKey,
  getDeveloperApiOverview,
  getDeveloperApiScopes,
  listDeveloperApiKeys,
  listDeveloperApiLogs,
  revokeDeveloperApiKey,
  rotateDeveloperApiKey,
  updateDeveloperApiKey,
} from "../controllers/developer-api.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authenticateDeveloperApiKey, requireDeveloperApiScope } from "../middleware/developer-api-authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { ApiError } from "../utils/ApiError.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";
import { ApiRateLimitCounter } from "../models/ApiRateLimitCounter.js";
import { DEVELOPER_API_OPENAPI } from "../config/developer-api-openapi.js";

function rateLimitResponse(req: Request, res: Response) {
  res.locals.developerApiErrorCode = "RATE_LIMIT_EXCEEDED";
  res.status(429).json({
    success: false,
    error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many API requests. Wait for the rate-limit window to reset.", requestId: req.requestId },
  });
}

const publicIpLimit = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (req, res) => rateLimitResponse(req, res),
});

const requireHttpsInProduction: RequestHandler = (req, res, next) => {
  if (env.NODE_ENV === "production" && !req.secure) {
    res.status(426).json({
      success: false,
      error: { code: "HTTPS_REQUIRED", message: "Use HTTPS to access the EarnStack Developer API.", requestId: req.requestId },
    });
    return;
  }
  next();
};

const persistentApiKeyRateLimit: RequestHandler = async (req, res, next) => {
  const context = req.developerApi;
  if (!context) {
    next(new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY"));
    return;
  }
  const now = new Date();
  const windowStart = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const filter = { apiKeyId: context.apiKeyId, windowStart };
  let counter;
  try {
    counter = await ApiRateLimitCounter.findOneAndUpdate(
      filter,
      {
        $inc: { count: 1 },
        $setOnInsert: {
          businessId: context.businessId,
          apiKeyId: context.apiKeyId,
          windowStart,
          expiresAt: new Date(windowStart.getTime() + 2 * 60_000),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    counter = await ApiRateLimitCounter.findOneAndUpdate(filter, { $inc: { count: 1 } }, { new: true });
    if (!counter) throw error;
  }
  if (!counter) throw new ApiError(503, "API rate limit could not be checked", "RATE_LIMIT_UNAVAILABLE");
  const limit = context.environment === "test" ? 30 : 300;
  const reset = Math.ceil(windowStart.getTime() / 1000) + 60;
  const remaining = Math.max(0, limit - counter.count);
  res.setHeader("RateLimit-Limit", String(limit));
  res.setHeader("RateLimit-Remaining", String(remaining));
  res.setHeader("RateLimit-Reset", String(reset));
  res.setHeader("RateLimit-Policy", `${limit};w=60`);
  if (counter.count > limit) {
    res.setHeader("Retry-After", String(Math.max(1, reset - Math.floor(now.getTime() / 1000))));
    rateLimitResponse(req, res);
    return;
  }
  next();
};

export const publicDeveloperApiRouter = Router();
publicDeveloperApiRouter.use(requireHttpsInProduction);
publicDeveloperApiRouter.use(publicIpLimit);
publicDeveloperApiRouter.get("/openapi.json", (_req, res) => {
  res.json(DEVELOPER_API_OPENAPI);
});
publicDeveloperApiRouter.get("/test", authenticateDeveloperApiKey, persistentApiKeyRateLimit, testDeveloperApiConnection);
publicDeveloperApiRouter.use(authenticateDeveloperApiKey, persistentApiKeyRateLimit);
publicDeveloperApiRouter.get("/business", requireDeveloperApiScope("business:read"), getPublicBusiness);
publicDeveloperApiRouter.get("/products", requireDeveloperApiScope("products:read"), listPublicProducts);
publicDeveloperApiRouter.get("/products/:id", requireDeveloperApiScope("products:read"), getPublicProduct);
publicDeveloperApiRouter.get("/inventory", requireDeveloperApiScope("inventory:read"), listPublicInventory);
publicDeveloperApiRouter.get("/inventory/:productId", requireDeveloperApiScope("inventory:read"), getPublicInventory);
publicDeveloperApiRouter.get("/customers", requireDeveloperApiScope("customers:read"), listPublicCustomers);
publicDeveloperApiRouter.get("/cashback/customers/:customerId/balance", requireDeveloperApiScope("cashback:read"), getCashbackBalance);
publicDeveloperApiRouter.get("/cashback/customers/:customerId/transactions", requireDeveloperApiScope("cashback:read"), listCashbackTransactions);
publicDeveloperApiRouter.post("/cashback/earn", requireDeveloperApiScope("cashback:earn"), earnCashback);
publicDeveloperApiRouter.post("/cashback/redeem", requireDeveloperApiScope("cashback:redeem"), redeemCashback);
publicDeveloperApiRouter.use((_req, res) => {
  res.locals.developerApiErrorCode = "NOT_FOUND";
  res.status(404).json({
    success: false,
    error: { code: "NOT_FOUND", message: "API endpoint not found.", requestId: _req.requestId },
  });
});
const publicApiErrorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const known = error instanceof ApiError;
  const parser = error as { status?: unknown; type?: unknown };
  const parserStatus = typeof parser?.status === "number" && parser.status >= 400 && parser.status < 500
    ? parser.status
    : undefined;
  const status = known ? error.statusCode : parserStatus ?? 500;
  const code = known ? error.code ?? "REQUEST_ERROR"
    : status === 429 ? "RATE_LIMIT_EXCEEDED"
      : status === 400 ? "INVALID_REQUEST"
        : status === 413 ? "REQUEST_BODY_TOO_LARGE"
          : "INTERNAL_SERVER_ERROR";
  res.locals.developerApiErrorCode = code;
  if (status >= 500) logger.error({ err: error, requestId: req.requestId, method: req.method, path: req.path }, "Public developer API request failed");
  res.status(status).json({
    success: false,
    error: {
      code,
      message: known ? error.message
        : status === 400 ? "The request is invalid. Check the submitted parameters and try again."
          : status === 413 ? "The request body is too large."
            : "An unexpected error occurred.",
      requestId: req.requestId,
    },
  });
};
publicDeveloperApiRouter.use(publicApiErrorHandler);

export const developerManagementRouter = Router();
developerManagementRouter.use(authenticate, requireBusinessModule("developer_api"));
developerManagementRouter.get("/overview", getDeveloperApiOverview);
developerManagementRouter.get("/scopes", getDeveloperApiScopes);
developerManagementRouter.get("/keys", listDeveloperApiKeys);
developerManagementRouter.post("/keys", createDeveloperApiKey);
developerManagementRouter.patch("/keys/:id", updateDeveloperApiKey);
developerManagementRouter.post("/keys/:id/revoke", revokeDeveloperApiKey);
developerManagementRouter.post("/keys/:id/rotate", rotateDeveloperApiKey);
developerManagementRouter.delete("/keys/:id", archiveDeveloperApiKey);
developerManagementRouter.get("/logs", listDeveloperApiLogs);
