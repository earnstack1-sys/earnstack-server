import { Types } from "mongoose";
import {
  CORE_SUBSCRIPTION_MODULES,
  getFreeTrialEndDate,
  OPTIONAL_SUBSCRIPTION_MODULES,
  getPlanEntitledModules,
  normalizeSelectedModules,
} from "../config/subscription-plans.js";
import { MAX_ACTIVE_OPTIONAL_MODULES } from "../config/business-module-registry.js";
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
  void activeModules;
  const selectedModules: string[] = [];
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
  const maxActiveOptionalModules = isFreeTrial || subscription.plan === "business" || subscription.plan === "basic"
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
  void businessId; void modules; void actorId;
  throw new ApiError(400, "Feature selection is not required for the EarnStack subscription", "MODULE_SELECTION_NOT_REQUIRED");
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
