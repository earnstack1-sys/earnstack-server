import type { RequestHandler } from "express";
import { z } from "zod";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { DEFAULT_BUSINESS_MODULES, recommendedBusinessModules } from "../config/business-module-registry.js";
import { OPTIONAL_SUBSCRIPTION_MODULES } from "../config/subscription-plans.js";
import { BusinessPlanSubscription } from "../models/BusinessPlanSubscription.js";
import { startBusinessTrial } from "../services/subscription.service.js";

const createSchema = z.object({
  name: z.string().trim().min(1).max(160), email: z.string().trim().email().max(254),
  address: z.string().trim().max(500).optional(), city: z.string().trim().max(100).optional(), state: z.string().trim().max(100).optional(),
  businessCategory: z.enum(["retail_fashion", "restaurant_food", "beauty_services", "professional_services", "wholesale_distribution", "online_business", "other"]).default("other"),
  productTypes: z.array(z.enum(["physical", "services", "digital", "combination"])).default([]),
  salesChannels: z.array(z.enum(["in_person", "online", "social_media", "marketplace"])).default([]),
  hasPhysicalLocation: z.boolean().default(false), sellsOnline: z.boolean().default(false), hasMultipleBranches: z.boolean().default(false),
  currency: z.enum(["NGN", "USD", "GBP", "EUR", "GHS", "KES", "ZAR"]).default("NGN"),
  activeModules: z.array(z.string()).optional(), description: z.string().trim().max(2000).optional(),
});

export const createBusiness: RequestHandler = async (req, res) => {
  if (!req.auth?.userId || ![UserRole.BUSINESS_ADMIN, UserRole.PLATFORM_ADMIN].includes(req.auth.role as UserRole)) throw new ApiError(403, "Forbidden");
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Business name and valid email are required");
  const user = await User.findOne().where("_id").equals(req.auth.userId);
  if (!user) throw new ApiError(401, "Unauthorized");
  if (user.role !== UserRole.PLATFORM_ADMIN && user.role !== UserRole.BUSINESS_ADMIN) throw new ApiError(403, "Forbidden");
  if (user.role === UserRole.BUSINESS_ADMIN) {
    const optionalModuleIds = new Set<string>(OPTIONAL_SUBSCRIPTION_MODULES);
    const optionalSelection = [...new Set((parsed.data.activeModules ?? []).filter((id) => !DEFAULT_BUSINESS_MODULES.some((coreId) => coreId === id)))];
    if (optionalSelection.length !== 3 || optionalSelection.some((id) => !optionalModuleIds.has(id))) {
      throw new ApiError(400, "Choose exactly three available optional modules", "INVALID_MODULE_SELECTION");
    }
    const existingBusiness = await Business.findOne().where("ownerId").equals(user._id);
    if (existingBusiness) {
      const subscription = await BusinessPlanSubscription.findOne().where("businessId").equals(existingBusiness._id).select("_id");
      const chosen = new Set(subscription
        ? existingBusiness.activeModules ?? DEFAULT_BUSINESS_MODULES
        : [...optionalSelection, ...DEFAULT_BUSINESS_MODULES]);
      const { activeModules: _activeModules, ...onboardingFields } = parsed.data;
      existingBusiness.set({ ...onboardingFields, email: parsed.data.email.toLowerCase(), activeModules: [...chosen], recommendedModules: recommendedBusinessModules(parsed.data.businessCategory), onboardingStatus: "completed", onboardingCompletedAt: existingBusiness.onboardingCompletedAt ?? new Date(), status: "active" });
      await existingBusiness.save();
      await startBusinessTrial(existingBusiness._id, existingBusiness.activeModules ?? []);
      if (user.businessId?.toString() !== existingBusiness._id.toString()) {
        user.businessId = existingBusiness._id;
        await user.save();
      }
      res.json({ message: "Business already exists", business: existingBusiness });
      return;
    }
  }
  const { name, email, activeModules, businessCategory, ...optionalFields } = parsed.data;
  const optionalModuleIds = new Set<string>(OPTIONAL_SUBSCRIPTION_MODULES);
  const optionalSelection = [...new Set((activeModules ?? []).filter((id) => !DEFAULT_BUSINESS_MODULES.some((coreId) => coreId === id)))];
  if (optionalSelection.length !== 3 || optionalSelection.some((id) => !optionalModuleIds.has(id))) {
    throw new ApiError(400, "Choose exactly three available optional modules", "INVALID_MODULE_SELECTION");
  }
  const selected = new Set([...optionalSelection, ...DEFAULT_BUSINESS_MODULES]);
  if (await Business.findOne().where("name").equals(name)) throw new ApiError(409, "Business name already exists. Please choose a different name.");
  if (await Business.findOne().where("email").equals(email.toLowerCase())) throw new ApiError(409, "Business already exists");
  const business = await Business.create({ name, email: email.toLowerCase(), ...optionalFields, businessCategory, activeModules: [...selected], recommendedModules: recommendedBusinessModules(businessCategory), onboardingStatus: "completed", onboardingCompletedAt: new Date(), ownerId: user._id, status: "active" });
  await startBusinessTrial(business._id, business.activeModules);
  user.businessId = business._id;
  user.status = "active";
  await user.save();
  res.status(201).json({ message: "Business created successfully", business });
};

export const getBusiness: RequestHandler = async (req, res) => {
  if (!req.auth?.userId) throw new ApiError(401, "Unauthorized");
  if (req.auth.role === UserRole.PLATFORM_ADMIN) {
    const businesses = await Business.find().sort({ createdAt: -1 });
    res.json(businesses); return;
  }
  const business = await Business.findOne().where("ownerId").equals(req.auth.userId);
  if (!business) throw new ApiError(404, "Business not found");
  res.json(business);
};
