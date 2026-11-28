import type { RequestHandler } from "express";
import { Business } from "../models/Business.js";
import { getDashboardActiveModules } from "../config/business-module-registry.js";
import { ApiError } from "../utils/ApiError.js";
import { getBusinessEntitlements } from "../services/subscription.service.js";
import { findBusinessModule } from "../config/business-module-registry.js";

export function requireBusinessModule(moduleId: string): RequestHandler {
  return async (req, _res, next) => {
    try {
      const module = findBusinessModule(moduleId);
      if (!module?.available && !module?.systemManaged) throw new ApiError(404, "Not found", "NOT_FOUND");
      if (!req.auth?.businessId) throw new ApiError(403, "A business account is required");
      const [business, entitlements] = await Promise.all([
        Business.findOne().where("_id").equals(req.auth.businessId).select("activeModules"),
        getBusinessEntitlements(req.auth.businessId),
      ]);
      if (!business) throw new ApiError(404, "Business not found");
      if (!entitlements.isAccessActive) throw new ApiError(402, "Your subscription has expired. Upgrade to restore access; your data remains saved.", "SUBSCRIPTION_EXPIRED");
      if (!entitlements.entitledModules.includes(moduleId)) throw new ApiError(402, "This feature is not included in your current plan. Choose a plan or update your module selections.", "MODULE_NOT_ENTITLED");
      const active = new Set(getDashboardActiveModules(business.activeModules ?? [], entitlements.maxActiveOptionalModules, entitlements.entitledModules));
      if (!active.has(moduleId)) throw new ApiError(403, `This feature is turned off or outside the active feature limit. Turn off another feature and enable it from the Features page.`, "MODULE_INACTIVE");
      next();
    } catch (error) { next(error); }
  };
}
