import type { Request } from "express";
import mongoose from "mongoose";
import { BusinessIntelligenceAuditLog, type BusinessIntelligenceAuditEvent } from "../../models/BusinessIntelligenceAuditLog.js";
import { BusinessIntelligencePermission } from "../../models/BusinessIntelligencePermission.js";
import { UserRole } from "../../models/User.js";
import { ApiError } from "../../utils/ApiError.js";

export function requireBusinessIntelligenceAdmin(req: Request): { businessId: string; userId: string } {
  if (!req.auth?.businessId || !req.auth.userId || req.auth.role !== UserRole.BUSINESS_ADMIN) {
    throw new ApiError(403, "Business Intelligence is currently available to business administrators only. Staff data permissions are not configured for this feature.", "BUSINESS_INTELLIGENCE_ACCESS_DENIED");
  }
  if (!mongoose.isValidObjectId(req.auth.businessId) || !mongoose.isValidObjectId(req.auth.userId)) {
    throw new ApiError(403, "The authenticated business context is invalid", "INVALID_BUSINESS_CONTEXT");
  }
  return { businessId: req.auth.businessId, userId: req.auth.userId };
}

export async function assertBusinessIntelligencePermission(businessId: string, userId: string, updateLastAccess = true) {
  const filter = { businessId, status: "active" as const };
  const permission = updateLastAccess
    ? await BusinessIntelligencePermission.findOneAndUpdate(filter, { $set: { lastAccessAt: new Date() } }, { new: true }).lean()
    : await BusinessIntelligencePermission.findOne(filter).lean();
  if (!permission) throw new ApiError(403, "Business Intelligence data access has not been granted or has been revoked", "BUSINESS_INTELLIGENCE_PERMISSION_REQUIRED");
  if (!permission.scope.includes("business_profile")) {
    throw new ApiError(403, "The granted Business Intelligence permission does not include business profile access", "BUSINESS_INTELLIGENCE_SCOPE_MISSING");
  }
  if (!mongoose.isValidObjectId(userId)) throw new ApiError(403, "The authenticated user context is invalid", "INVALID_USER_CONTEXT");
  return permission;
}

export async function writeBusinessIntelligenceAudit(input: {
  businessId: string;
  userId: string;
  eventType: BusinessIntelligenceAuditEvent;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await BusinessIntelligenceAuditLog.create({
    businessId: input.businessId,
    userId: input.userId,
    eventType: input.eventType,
    metadata: input.metadata ?? {},
  });
}
