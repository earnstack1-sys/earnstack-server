import type { Request, RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  DEVELOPER_API_SCOPES,
  isDeveloperApiScope,
  type DeveloperApiScope,
} from "../config/developer-api-scopes.js";
import {
  DEFAULT_BUSINESS_MODULES,
  SYSTEM_MANAGED_BUSINESS_MODULES,
} from "../config/business-module-registry.js";
import { Business } from "../models/Business.js";
import { ApiIntegration } from "../models/ApiIntegration.js";
import { ApiKey } from "../models/ApiKey.js";
import { ApiRequestLog } from "../models/ApiRequestLog.js";
import { ApiError } from "../utils/ApiError.js";
import { createApiCredential } from "../services/developer-api-key.service.js";

function ownerContext(req: Request) {
  if (!req.auth?.businessId || !req.auth.userId || req.auth.role !== "BUSINESS_ADMIN")
    throw new ApiError(403, "Only the business owner can manage developer API credentials", "BUSINESS_OWNER_REQUIRED");
  return { businessId: req.auth.businessId, userId: req.auth.userId };
}

const createKeySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(""),
  integrationType: z.enum(["website", "mobile_app", "pos", "ecommerce", "custom", "other"]).default("custom"),
  environment: z.enum(["test", "live"]),
  scopes: z.array(z.string()).min(1).max(DEVELOPER_API_SCOPES.length),
  expiresAt: z.coerce.date().optional(),
}).strict();

async function validateScopes(scopes: string[], businessId: string): Promise<DeveloperApiScope[]> {
  const unique = [...new Set(scopes)];
  if (unique.length !== scopes.length)
    throw new ApiError(400, "One or more selected API permissions are unavailable", "INVALID_API_SCOPES");
  const business = await Business.findOne().where("_id").equals(businessId).select("activeModules");
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  const activeModules = new Set([
    ...(business.activeModules ?? []),
    ...DEFAULT_BUSINESS_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
  ]);
  const validated: DeveloperApiScope[] = [];
  for (const scope of unique) {
    if (!isDeveloperApiScope(scope))
      throw new ApiError(400, "One or more selected API permissions are unavailable", "INVALID_API_SCOPES");
    const requiredModule = DEVELOPER_API_SCOPES.find((definition) => definition.scope === scope)?.module;
    if (requiredModule && !activeModules.has(requiredModule))
      throw new ApiError(409, `Enable the ${requiredModule} feature before granting its API permission`, "MODULE_INACTIVE");
    validated.push(scope);
  }
  return validated;
}

async function createKeyRecord(input: {
  businessId: string;
  userId: string;
  integrationId: string;
  name: string;
  description: string;
  environment: "test" | "live";
  scopes: DeveloperApiScope[];
  expiresAt?: Date;
  rotatedFrom?: string;
}) {
  const credential = createApiCredential(input.environment);
  const apiKey = await ApiKey.create({
    businessId: input.businessId,
    integrationId: input.integrationId,
    name: input.name,
    description: input.description,
    keyPrefix: credential.prefix,
    hashedSecret: credential.hashedSecret.toString("hex"),
    environment: input.environment,
    scopes: input.scopes,
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    createdBy: input.userId,
    ...(input.rotatedFrom ? { rotatedFrom: input.rotatedFrom } : {}),
  });
  return { apiKey, secret: credential.key };
}

function safeApiKey(apiKey: { toObject: () => Record<string, unknown> }) {
  const result = apiKey.toObject();
  delete result.hashedSecret;
  return result;
}

export const getDeveloperApiOverview: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const sinceToday = new Date();
  sinceToday.setHours(0, 0, 0, 0);
  const monthStart = new Date(sinceToday.getFullYear(), sinceToday.getMonth(), 1);
  const [activeKeys, integrations, today, month, recentActivity] = await Promise.all([
    ApiKey.countDocuments({ businessId, status: "active" }),
    ApiIntegration.countDocuments({ businessId, status: "active" }),
    ApiRequestLog.aggregate([
      { $match: { businessId: new mongoose.Types.ObjectId(businessId), createdAt: { $gte: sinceToday } } },
      { $group: { _id: null, total: { $sum: 1 }, successful: { $sum: { $cond: [{ $lt: ["$statusCode", 400] }, 1, 0] } }, averageResponseTimeMs: { $avg: "$responseTimeMs" } } },
    ]),
    ApiRequestLog.aggregate([
      { $match: { businessId: new mongoose.Types.ObjectId(businessId), createdAt: { $gte: monthStart } } },
      { $group: { _id: null, total: { $sum: 1 }, successful: { $sum: { $cond: [{ $lt: ["$statusCode", 400] }, 1, 0] } } } },
    ]),
    ApiRequestLog.find({ businessId }).sort({ createdAt: -1 }).limit(10).populate("apiKeyId", "name keyPrefix environment").lean(),
  ]);
  res.json({
    status: "active",
    activeKeys,
    today: today[0] ?? { total: 0, successful: 0, averageResponseTimeMs: 0 },
    month: month[0] ?? { total: 0, successful: 0 },
    recentActivity,
    limits: { requestsPerMinutePerKey: 300 },
  });
};

export const listDeveloperApiKeys: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const now = new Date();
  await ApiKey.updateMany(
    {
      businessId,
      status: "active",
      $or: [
        { expiresAt: { $lte: now } },
        { rotationExpiresAt: { $lte: now } },
      ],
    },
    { $set: { status: "expired" } },
  );
  const items = await ApiKey.find({ businessId })
    .select("-hashedSecret")
    .sort({ createdAt: -1 })
    .populate("integrationId", "name integrationType")
    .lean();
  res.json({ items });
};

export const createDeveloperApiKey: RequestHandler = async (req, res) => {
  const { businessId, userId } = ownerContext(req);
  const parsed = createKeySchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid API key details", "INVALID_API_KEY");
  const scopes = await validateScopes(parsed.data.scopes, businessId);
  if (parsed.data.expiresAt && parsed.data.expiresAt <= new Date())
    throw new ApiError(400, "The expiry date must be in the future", "INVALID_API_KEY_EXPIRY");
  const integration = await ApiIntegration.create({
    businessId,
    name: parsed.data.name,
    integrationType: parsed.data.integrationType,
    description: parsed.data.description,
    createdBy: userId,
  });
  const { apiKey, secret } = await createKeyRecord({
    businessId,
    userId,
    integrationId: integration._id.toString(),
    name: parsed.data.name,
    description: parsed.data.description,
    environment: parsed.data.environment,
    scopes,
    expiresAt: parsed.data.expiresAt,
  });
  res.status(201).json({
    key: secret,
    warning: parsed.data.environment === "live"
      ? "Copy this secret now. It cannot be shown again. Keep it server-side and use HTTPS."
      : "This test key can only call the test connectivity endpoint and cannot access live business records.",
    apiKey: safeApiKey(apiKey),
    integration: integration.toJSON(),
  });
};

export const updateDeveloperApiKey: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const parsed = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    scopes: z.array(z.string()).min(1).max(DEVELOPER_API_SCOPES.length).optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Invalid API key update", "INVALID_API_KEY_UPDATE");
  const updates = {
    ...(parsed.data.name ? { name: parsed.data.name } : {}),
    ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
    ...(parsed.data.scopes ? { scopes: await validateScopes(parsed.data.scopes, businessId) } : {}),
  };
  if (!Object.keys(updates).length) throw new ApiError(400, "No API key changes were provided", "EMPTY_API_KEY_UPDATE");
  const apiKey = await ApiKey.findOneAndUpdate(
    { _id: req.params.id, businessId, status: "active" },
    { $set: updates },
    { new: true, runValidators: true },
  ).select("-hashedSecret");
  if (!apiKey) throw new ApiError(404, "Active API key not found", "API_KEY_NOT_FOUND");
  if (parsed.data.name) await ApiIntegration.updateOne({ _id: apiKey.integrationId, businessId }, { $set: { name: parsed.data.name } });
  if (parsed.data.description !== undefined) await ApiIntegration.updateOne({ _id: apiKey.integrationId, businessId }, { $set: { description: parsed.data.description } });
  res.json({ apiKey });
};

export const revokeDeveloperApiKey: RequestHandler = async (req, res) => {
  const { businessId, userId } = ownerContext(req);
  const result = await ApiKey.updateOne(
    { _id: req.params.id, businessId, status: "active" },
    { $set: { status: "revoked", revokedAt: new Date(), revokedBy: userId, rotationExpiresAt: null } },
  );
  if (result.matchedCount !== 1) throw new ApiError(404, "Active API key not found", "API_KEY_NOT_FOUND");
  res.json({ revoked: true });
};

export const archiveDeveloperApiKey: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const result = await ApiKey.updateOne(
    { _id: req.params.id, businessId, status: { $in: ["revoked", "expired"] } },
    { $set: { archivedAt: new Date() } },
  );
  if (result.matchedCount !== 1) throw new ApiError(409, "Only revoked or expired API keys can be archived", "API_KEY_MUST_BE_INACTIVE");
  res.json({ archived: true });
};

export const rotateDeveloperApiKey: RequestHandler = async (req, res) => {
  const { businessId, userId } = ownerContext(req);
  const parsed = z.object({ gracePeriodHours: z.number().int().min(0).max(168).default(0) }).strict().safeParse(req.body ?? {});
  if (!parsed.success) throw new ApiError(400, "Grace period must be between 0 and 168 hours", "INVALID_ROTATION_GRACE_PERIOD");
  const current = await ApiKey.findOne({ _id: req.params.id, businessId, status: "active" });
  if (!current) throw new ApiError(404, "Active API key not found", "API_KEY_NOT_FOUND");
  if ((current.expiresAt && current.expiresAt <= new Date())
      || (current.rotationExpiresAt && current.rotationExpiresAt <= new Date())) {
    await ApiKey.updateOne({ _id: current._id, status: "active" }, { $set: { status: "expired" } });
    throw new ApiError(409, "Expired API keys cannot be rotated", "API_KEY_EXPIRED");
  }
  if (current.rotationExpiresAt)
    throw new ApiError(409, "This API key is already scheduled for rotation", "API_KEY_ROTATION_PENDING");
  const { apiKey, secret } = await createKeyRecord({
    businessId,
    userId,
    integrationId: current.integrationId.toString(),
    name: current.name,
    description: current.description,
    environment: current.environment,
    scopes: current.scopes,
    rotatedFrom: current._id.toString(),
    ...(current.expiresAt ? { expiresAt: current.expiresAt } : {}),
  });
  const oldKeyUpdate = parsed.data.gracePeriodHours === 0
    ? await ApiKey.updateOne({ _id: current._id, status: "active" }, { $set: { status: "revoked", revokedAt: new Date(), revokedBy: userId } })
    : await ApiKey.updateOne({ _id: current._id, status: "active" }, { $set: { rotationExpiresAt: new Date(Date.now() + parsed.data.gracePeriodHours * 60 * 60 * 1000) } });
  if (oldKeyUpdate.matchedCount !== 1) {
    await ApiKey.updateOne({ _id: apiKey._id, status: "active" }, { $set: { status: "revoked", revokedAt: new Date(), revokedBy: userId } });
    throw new ApiError(409, "The original API key changed during rotation. Retry with its current status.", "API_KEY_ROTATION_CONFLICT");
  }
  res.status(201).json({
    key: secret,
    warning: "Copy this secret now. It cannot be shown again. Keep it server-side and use HTTPS.",
    apiKey: safeApiKey(apiKey),
    oldKeyValidUntil: parsed.data.gracePeriodHours ? new Date(Date.now() + parsed.data.gracePeriodHours * 60 * 60 * 1000) : null,
  });
};

export const listDeveloperApiLogs: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const filter: Record<string, unknown> = { businessId };
  if (typeof req.query.apiKeyId === "string") filter.apiKeyId = req.query.apiKeyId;
  if (typeof req.query.apiKeyId === "string" && !mongoose.isValidObjectId(req.query.apiKeyId))
    throw new ApiError(400, "Invalid API key filter", "INVALID_LOG_FILTER");
  if (typeof req.query.method === "string") {
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(req.query.method.toUpperCase()))
      throw new ApiError(400, "Invalid HTTP method filter", "INVALID_LOG_FILTER");
    filter.method = req.query.method.toUpperCase();
  }
  if (typeof req.query.status === "string") {
    const statusCode = Number(req.query.status);
    if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599)
      throw new ApiError(400, "Invalid status code filter", "INVALID_LOG_FILTER");
    filter.statusCode = statusCode;
  }
  if (typeof req.query.from === "string" || typeof req.query.to === "string") {
    const range: Record<string, Date> = {};
    if (typeof req.query.from === "string") {
      if (Number.isNaN(Date.parse(req.query.from))) throw new ApiError(400, "Invalid start date filter", "INVALID_LOG_FILTER");
      range.$gte = new Date(req.query.from);
    }
    if (typeof req.query.to === "string") {
      if (Number.isNaN(Date.parse(req.query.to))) throw new ApiError(400, "Invalid end date filter", "INVALID_LOG_FILTER");
      range.$lte = new Date(req.query.to);
    }
    if (range.$gte && range.$lte && range.$gte > range.$lte)
      throw new ApiError(400, "The start date must be before the end date", "INVALID_LOG_FILTER");
    if (Object.keys(range).length) filter.createdAt = range;
  }
  const [items, total] = await Promise.all([
    ApiRequestLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("apiKeyId", "name keyPrefix environment").lean(),
    ApiRequestLog.countDocuments(filter),
  ]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const getDeveloperApiScopes: RequestHandler = async (req, res) => {
  const { businessId } = ownerContext(req);
  const business = await Business.findOne().where("_id").equals(businessId).select("activeModules");
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  const activeModules = new Set([
    ...(business.activeModules ?? []),
    ...DEFAULT_BUSINESS_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
  ]);
  res.json({
    scopes: DEVELOPER_API_SCOPES.filter((definition) => !definition.module || activeModules.has(definition.module)),
  });
};
