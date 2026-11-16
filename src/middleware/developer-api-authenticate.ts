import type { RequestHandler } from "express";
import { ApiKey, type ApiKeyRecord } from "../models/ApiKey.js";
import { ApiIntegration } from "../models/ApiIntegration.js";
import { ApiRequestLog } from "../models/ApiRequestLog.js";
import { Business } from "../models/Business.js";
import { getDashboardActiveModules } from "../config/business-module-registry.js";
import { moduleForDeveloperApiScope, type DeveloperApiScope } from "../config/developer-api-scopes.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/ApiError.js";
import { parseApiCredential, verifyApiSecret } from "../services/developer-api-key.service.js";
import { getBusinessEntitlements } from "../services/subscription.service.js";

export const authenticateDeveloperApiKey: RequestHandler = async (req, res, next) => {
  const authorization = req.header("authorization");
  const presentedKey = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const credential = presentedKey ? parseApiCredential(presentedKey) : null;
  if (!credential)
    throw new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY");

  const apiKey = await ApiKey.findOne()
    .where("keyPrefix").equals(credential.prefix)
    .where("environment").equals(credential.environment)
    .where("status").equals("active")
    .select("+hashedSecret")
    .lean<ApiKeyRecord>();
  if (!apiKey || !verifyApiSecret(credential.secret, apiKey.hashedSecret))
    throw new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY");

  const now = new Date();
  if ((apiKey.expiresAt && apiKey.expiresAt <= now)
      || (apiKey.rotationExpiresAt && apiKey.rotationExpiresAt <= now)) {
    await ApiKey.updateOne(
      { _id: apiKey._id, status: "active" },
      { $set: { status: "expired" } },
    );
    throw new ApiError(401, "This API key has expired", "API_KEY_EXPIRED");
  }

  const [business, integration, entitlements] = await Promise.all([
    Business.findOne()
      .where("_id").equals(apiKey.businessId)
      .where("isActive").equals(true)
      .where("status").equals("active")
      .where("platformBlocked").ne(true)
      .where("activeModules").equals("developer_api")
      .select("activeModules"),
    ApiIntegration.findOne()
      .where("_id").equals(apiKey.integrationId)
      .where("businessId").equals(apiKey.businessId)
      .where("status").equals("active")
      .select("_id"),
    getBusinessEntitlements(apiKey.businessId),
  ]);
  if (!business || !integration)
    throw new ApiError(401, "This API credential is not active", "API_KEY_UNAVAILABLE");
  if (!entitlements.isAccessActive)
    throw new ApiError(402, "The business subscription has expired. Upgrade to restore API access; business data is preserved.", "SUBSCRIPTION_EXPIRED");
  if (!entitlements.entitledModules.includes("developer_api"))
    throw new ApiError(402, "The Developer API is not included in this business plan.", "MODULE_NOT_ENTITLED");

  req.developerApi = {
    businessId: apiKey.businessId.toString(),
    apiKeyId: apiKey._id.toString(),
    integrationId: apiKey.integrationId.toString(),
    environment: apiKey.environment,
    scopes: apiKey.scopes,
    activeModules: getDashboardActiveModules(business.activeModules ?? [], entitlements.maxActiveOptionalModules, entitlements.entitledModules),
  };
  void ApiKey.updateOne({ _id: apiKey._id, status: "active" }, { $set: { lastUsedAt: now } })
    .catch((error: unknown) => logger.error({ err: error, apiKeyId: apiKey._id }, "Could not update API key last-used time"));
  const startedAt = Date.now();
  res.on("finish", () => {
    const expiresAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
    void ApiRequestLog.create({
      businessId: apiKey.businessId,
      apiKeyId: apiKey._id,
      integrationId: apiKey.integrationId,
      requestId: req.requestId ?? "",
      method: req.method,
      path: `${req.baseUrl}${req.path}`.slice(0, 200),
      statusCode: res.statusCode,
      responseTimeMs: Math.max(0, Date.now() - startedAt),
      environment: apiKey.environment,
      ...(res.locals.developerApiErrorCode ? { errorCode: String(res.locals.developerApiErrorCode).slice(0, 80) } : {}),
      expiresAt,
    }).catch((error: unknown) => logger.error({ err: error, apiKeyId: apiKey._id, requestId: req.requestId }, "Could not write developer API request log"));
  });
  next();
};

export function requireDeveloperApiScope(scope: DeveloperApiScope): RequestHandler {
  return async (req, _res, next) => {
    try {
      const context = req.developerApi;
      if (!context) throw new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY");
      if (context.environment === "test")
        throw new ApiError(403, "Test keys are isolated from live business data; this endpoint is available only to live keys.", "TEST_KEY_LIVE_DATA_BLOCKED");
      if (!context.scopes.includes(scope))
        throw new ApiError(403, "Your API key does not have permission to perform this action.", "INSUFFICIENT_SCOPE");
      const requiredModule = moduleForDeveloperApiScope(scope);
      if (requiredModule && !context.activeModules.includes(requiredModule))
        throw new ApiError(403, "The EarnStack feature required by this API scope is turned off.", "MODULE_INACTIVE");
      next();
    } catch (error) {
      next(error);
    }
  };
}
