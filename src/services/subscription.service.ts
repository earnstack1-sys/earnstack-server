import { Types } from "mongoose";
import {
  CORE_SUBSCRIPTION_MODULES,
  getFreeTrialEndDate,
  OPTIONAL_SUBSCRIPTION_MODULES,
  getPlanEntitledModules,
  normalizeSelectedModules,
  selectInitialTrialModules,
  validatePlanModules,
} from "../config/subscription-plans.js";
import { BUSINESS_MODULES, MAX_ACTIVE_OPTIONAL_MODULES } from "../config/business-module-registry.js";
import { Business } from "../models/Business.js";
import { BusinessPlanSubscription, type BusinessPlanSubscriptionStatus } from "../models/BusinessPlanSubscription.js";
import { SubscriptionAuditLog } from "../models/SubscriptionAuditLog.js";
import { SubscriptionPayment } from "../models/SubscriptionPayment.js";
import { SubscriptionPromotion } from "../models/SubscriptionPromotion.js";
import { SubscriptionPromotionRedemption } from "../models/SubscriptionPromotionRedemption.js";
import { SubscriptionMigrationAudit, SubscriptionMigrationRun } from "../models/SubscriptionMigrationAudit.js";
import { ApiError } from "../utils/ApiError.js";

export async function startBusinessTrial(
  businessId: string | Types.ObjectId,
  activeModules: readonly string[],
  startedAt = new Date(),
) {
  let selectedModules: string[];
  try {
    selectedModules = validatePlanModules("free", selectInitialTrialModules(activeModules));
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Choose exactly three optional modules to start your 30-day trial", "TRIAL_MODULE_SELECTION_REQUIRED");
  }
  const trialEndsAt = getFreeTrialEndDate(startedAt);
  return BusinessPlanSubscription.findOneAndUpdate(
    { businessId },
    {
      $setOnInsert: {
        businessId,
        plan: "free",
        status: "trialing",
        trialStartedAt: startedAt,
        trialEndsAt,
        selectedModules,
        cancelAtPeriodEnd: false,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, includeResultMetadata: false },
  );
}

export function effectiveSubscriptionStatus(input: {
  plan: "free" | "basic" | "business";
  status: BusinessPlanSubscriptionStatus;
  trialEndsAt?: Date;
  currentPeriodEndsAt?: Date;
}, now = new Date()): BusinessPlanSubscriptionStatus {
  if (input.status === "trialing" && (!input.trialEndsAt || input.trialEndsAt.getTime() <= now.getTime())) return "expired";
  if ((input.status === "active" || input.status === "cancelled") && (!input.currentPeriodEndsAt || input.currentPeriodEndsAt.getTime() <= now.getTime())) return "expired";
  return input.status;
}

export async function getBusinessEntitlements(businessId: string | Types.ObjectId, now = new Date()) {
  let subscription = await BusinessPlanSubscription.findOne({ businessId }).lean();
  if (!subscription) {
    const business = await Business.findOne().where("_id").equals(businessId).select("activeModules");
    if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
    const initialized = await startBusinessTrial(business._id, business.activeModules ?? [], now);
    subscription = initialized.toObject();
    await SubscriptionAuditLog.updateOne(
      { businessId: business._id, eventType: "trial_initialized" },
      {
        $setOnInsert: {
          businessId: business._id,
          eventType: "trial_initialized",
          metadata: {
            trialStartedAt: initialized.trialStartedAt,
            trialEndsAt: initialized.trialEndsAt,
            initializedOnDemand: true,
          },
        },
      },
      { upsert: true },
    );
  }
  const status = effectiveSubscriptionStatus(subscription, now);
  const selectedModules = normalizeSelectedModules(subscription.selectedModules);
  const isFreeTrial = subscription.plan === "free" && status === "trialing";
  const entitledModules = status === "active" || status === "trialing" || status === "cancelled"
    ? isFreeTrial
      ? getPlanEntitledModules("business", [])
      : getPlanEntitledModules(subscription.plan, subscription.selectedModules)
    : [];
  const maxActiveOptionalModules = isFreeTrial || subscription.plan === "business"
    ? "all" as const
    : MAX_ACTIVE_OPTIONAL_MODULES;
  const endDate = subscription.plan === "free" ? subscription.trialEndsAt : subscription.currentPeriodEndsAt;
  const remainingMilliseconds = endDate ? Math.max(0, endDate.getTime() - now.getTime()) : 0;
  const remainingDays = Math.ceil(remainingMilliseconds / 86_400_000);
  return {
    subscription,
    selectedModules,
    status,
    isFreeTrial,
    entitledModules,
    maxActiveOptionalModules,
    coreModules: [...CORE_SUBSCRIPTION_MODULES],
    optionalModules: [...OPTIONAL_SUBSCRIPTION_MODULES],
    remainingDays,
    remainingMilliseconds,
    endsAt: endDate,
    isAccessActive: status === "trialing" || status === "active" || status === "cancelled",
  };
}

export const CUSTOMER_LIMITS = { free: 20, basic: 100, business: null } as const;

export function getCustomerLimit(plan: keyof typeof CUSTOMER_LIMITS): number | null {
  return CUSTOMER_LIMITS[plan];
}

export const STAFF_LIMITS = { free: 10, basic: 50, business: null } as const;

export function getStaffLimit(plan: keyof typeof STAFF_LIMITS): number | null {
  return STAFF_LIMITS[plan];
}

export async function chooseBusinessModules(businessId: string | Types.ObjectId, modules: readonly string[], actorId: string | Types.ObjectId) {
  let subscription = await BusinessPlanSubscription.findOne({ businessId });
  if (!subscription) {
    await getBusinessEntitlements(businessId);
    subscription = await BusinessPlanSubscription.findOne({ businessId });
  }
  if (!subscription) throw new ApiError(500, "Business subscription could not be initialized", "SUBSCRIPTION_INITIALIZATION_FAILED");
  const effectiveStatus = effectiveSubscriptionStatus(subscription);
  if (effectiveStatus !== "trialing" && effectiveStatus !== "active" && effectiveStatus !== "cancelled") {
    throw new ApiError(402, "Your subscription is not active. Choose a plan to manage module access.", "SUBSCRIPTION_INACTIVE");
  }
  if (subscription.plan === "free") {
    throw new ApiError(400, "Your free trial includes every available feature. Turn features on or off in the Features page.", "TRIAL_FEATURES_ARE_SWITCHED_DIRECTLY");
  }
  let selected: string[];
  try {
    selected = validatePlanModules(subscription.plan, modules);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Invalid module selection", "INVALID_MODULE_SELECTION");
  }
  if (subscription.plan === "business") {
    throw new ApiError(400, "Business plan includes every optional module; use the Features page to choose which ones are active.", "MODULE_SELECTION_NOT_REQUIRED");
  }
  const business = await Business.findOne().where("_id").equals(businessId).select("activeModules");
  if (!business) throw new ApiError(404, "Business not found");
  const activeModules = new Set([...(business.activeModules ?? []), ...CORE_SUBSCRIPTION_MODULES]);
  const removed = subscription.selectedModules.filter((module) =>
    OPTIONAL_SUBSCRIPTION_MODULES.includes(module)
    && !selected.includes(module)
    && activeModules.has(module),
  );
  if (removed.length) {
    const dependents = BUSINESS_MODULES.filter((module) => activeModules.has(module.id) && module.dependencies.some((dependency) => removed.includes(dependency)));
    if (dependents.length) throw new ApiError(409, `Turn off dependent features before changing this selection: ${dependents.map((module) => module.name).join(", ")}`, "MODULE_DEPENDENCY_ACTIVE");
    for (const module of removed) activeModules.delete(module);
  }
  for (const module of selected) activeModules.add(module);
  business.activeModules = [...activeModules];
  await business.save();
  subscription.selectedModules = selected;
  await subscription.save();
  await SubscriptionAuditLog.create({
    businessId,
    userId: actorId,
    eventType: "modules_selected",
    metadata: { selectedModules: selected },
  });
  return { selectedModules: selected, activeModules: [...activeModules] };
}

export async function ensureSubscriptionIndexes(): Promise<void> {
  await Promise.all([
    BusinessPlanSubscription.createIndexes(),
    SubscriptionPayment.createIndexes(),
    SubscriptionPromotion.createIndexes(),
    SubscriptionPromotionRedemption.createIndexes(),
    SubscriptionAuditLog.createIndexes(),
    SubscriptionMigrationAudit.createIndexes(),
    SubscriptionMigrationRun.createIndexes(),
  ]);
  await SubscriptionPromotion.updateOne(
    { code: "NEWEARNSTACK30" },
    {
      $setOnInsert: {
        code: "NEWEARNSTACK30",
        name: "New EarnStack Offer",
        description: "Special yearly pricing for your first paid subscription.",
        status: "active",
        eligiblePlans: ["basic", "business"],
        eligibleBillingPeriods: ["yearly"],
        fixedPrices: { basic: 20_000, business: 30_000 },
        maxRedemptionsPerBusiness: 1,
      },
    },
    { upsert: true },
  );
}
