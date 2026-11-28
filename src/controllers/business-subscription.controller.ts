import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  CORE_SUBSCRIPTION_MODULES,
  FREE_TRIAL_DAYS,
  OPTIONAL_SUBSCRIPTION_MODULES,
  SUBSCRIPTION_PLANS,
  addCalendarPeriod,
  getPrice,
  validatePlanModules,
  type BillingPeriod,
  type PaidPlan,
} from "../config/subscription-plans.js";
import { env } from "../config/env.js";
import { Business } from "../models/Business.js";
import { BusinessPlanSubscription } from "../models/BusinessPlanSubscription.js";
import { SubscriptionAuditLog } from "../models/SubscriptionAuditLog.js";
import { SubscriptionPayment } from "../models/SubscriptionPayment.js";
import { SubscriptionPromotion } from "../models/SubscriptionPromotion.js";
import { SubscriptionPromotionRedemption } from "../models/SubscriptionPromotionRedemption.js";
import { calculatePromotionalPrice } from "../services/subscription-promotion-pricing.js";
import { BUSINESS_MODULES } from "../config/business-module-registry.js";
import { User, UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import {
  chooseBusinessModules,
  effectiveSubscriptionStatus,
  getBusinessEntitlements,
  startBusinessTrial,
} from "../services/subscription.service.js";

const planSchema = z.enum(["basic"]);
const billingPeriodSchema = z.enum(["monthly", "quarterly", "semiannual", "yearly"]);
const modulesSchema = z.array(z.string().min(1).max(64)).max(0);
const promoCodeSchema = z.string().trim().min(1).max(64).transform((value) => value.toUpperCase());
const referenceSchema = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9_-]+$/);
const initializeSchema = z.object({
  plan: planSchema,
  billingPeriod: billingPeriodSchema,
  modules: modulesSchema,
  promoCode: z.string().trim().max(64).optional(),
});
const promoValidateSchema = z.object({
  plan: planSchema,
  billingPeriod: billingPeriodSchema,
  code: promoCodeSchema,
});
const verifySchema = z.object({ reference: referenceSchema });
const moduleSelectionSchema = z.object({ modules: modulesSchema });

type BusinessRequest = Request & { auth?: NonNullable<Request["auth"]> };

function requireBusinessAdmin(req: BusinessRequest) {
  if (!req.auth?.businessId || !req.auth.userId || req.auth.role !== UserRole.BUSINESS_ADMIN) {
    throw new ApiError(403, "Only a business administrator can manage this subscription", "SUBSCRIPTION_ADMIN_REQUIRED");
  }
  if (!mongoose.isValidObjectId(req.auth.businessId) || !mongoose.isValidObjectId(req.auth.userId)) {
    throw new ApiError(403, "The authenticated business context is invalid", "INVALID_BUSINESS_CONTEXT");
  }
  return { businessId: req.auth.businessId, userId: req.auth.userId };
}

function getPlanSelection(plan: PaidPlan, modules: string[]) {
  try {
    return validatePlanModules(plan, modules);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Invalid module selection", "INVALID_MODULE_SELECTION");
  }
}

async function findEligiblePromotion(
  businessId: string,
  plan: PaidPlan,
  billingPeriod: BillingPeriod,
  code: string,
) {
  const promotion = await SubscriptionPromotion.findOne({ code, status: "active" }).lean();
  const now = new Date();
  if (!promotion || (promotion.startsAt && promotion.startsAt > now) || (promotion.endsAt && promotion.endsAt <= now)) {
    throw new ApiError(400, "This promotion is not currently available", "PROMOTION_UNAVAILABLE");
  }
  if (!promotion.eligiblePlans.includes(plan) || !promotion.eligibleBillingPeriods.includes(billingPeriod)) {
    throw new ApiError(400, "This promotion is not valid for the selected plan and billing period", "PROMOTION_NOT_APPLICABLE");
  }
  const originalAmount = getPrice(plan, billingPeriod);
  if (promotion.minimumPurchaseAmount !== undefined && originalAmount < promotion.minimumPurchaseAmount) {
    throw new ApiError(400, "This promotion does not apply to the selected purchase amount", "PROMOTION_MINIMUM_PURCHASE");
  }
  const [businessSubscription, hasVerifiedPayment] = await Promise.all([
    BusinessPlanSubscription.findOne({ businessId }).select("plan status"),
    SubscriptionPayment.exists({ businessId, status: "success" }),
  ]);
  if (promotion.newBusinessOnly && hasVerifiedPayment) {
    throw new ApiError(400, "This promotion is available to new subscribers only", "PROMOTION_NEW_BUSINESS_ONLY");
  }
  if (promotion.existingSubscriberOnly
    && (!businessSubscription || businessSubscription.status !== "active"
      || !["basic", "business"].includes(businessSubscription.plan))) {
    throw new ApiError(400, "This promotion is available to active subscribers only", "PROMOTION_EXISTING_SUBSCRIBER_ONLY");
  }
  const redemptionCount = await SubscriptionPromotionRedemption.countDocuments({ promotionId: promotion._id });
  if (promotion.maxRedemptions !== undefined && redemptionCount >= promotion.maxRedemptions) {
    throw new ApiError(400, "This promotion is no longer available", "PROMOTION_REDEMPTION_LIMIT_REACHED");
  }
  const redeemed = await SubscriptionPromotionRedemption.exists({ promotionId: promotion._id, businessId });
  if (redeemed) throw new ApiError(409, "This business has already used this promotion", "PROMOTION_ALREADY_REDEEMED");
  const discountedPrice = calculatePromotionalPrice(promotion, plan, billingPeriod, originalAmount);
  if (typeof discountedPrice !== "number" || discountedPrice < 1 || discountedPrice >= originalAmount) {
    throw new ApiError(400, "The promotion is not configured for this plan", "PROMOTION_CONFIGURATION_INVALID");
  }
  return { promotion, originalAmount, finalAmount: discountedPrice, discountAmount: originalAmount - discountedPrice };
}

export const getSubscriptionPlans: RequestHandler = async (_req, res) => {
  res.json({
    plans: Object.entries(SUBSCRIPTION_PLANS).filter(([id]) => id === "free" || id === "basic").map(([id, plan]) => ({
      id,
      ...plan,
      coreModules: CORE_SUBSCRIPTION_MODULES,
      modules: BUSINESS_MODULES.filter((module) => module.available && !module.systemManaged).map(({ id: moduleId, name, description, icon, dependencies }) => ({
        id: moduleId,
        name,
        description,
        icon,
        dependencies,
        core: CORE_SUBSCRIPTION_MODULES.includes(moduleId),
      })),
      optionalModules: OPTIONAL_SUBSCRIPTION_MODULES,
    })),
    currency: "NGN",
    trialDays: FREE_TRIAL_DAYS,
  });
};

export const getCurrentBusinessSubscription: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const business = await Business.findOne().where("_id").equals(businessId).select("name activeModules");
  if (!business) throw new ApiError(404, "Business not found");
  const access = await getBusinessEntitlements(businessId);
  res.json({
    businessName: business.name,
    plan: access.subscription.plan,
    status: access.status,
    billingPeriod: access.subscription.billingPeriod,
    trialStartedAt: access.subscription.trialStartedAt,
    trialEndsAt: access.subscription.trialEndsAt,
    currentPeriodStartedAt: access.subscription.currentPeriodStartedAt,
    currentPeriodEndsAt: access.subscription.currentPeriodEndsAt,
    cancelAtPeriodEnd: access.subscription.cancelAtPeriodEnd,
    remainingDays: access.remainingDays,
    selectedModules: access.selectedModules,
    activeModules: business.activeModules?.filter((id: string) => ["cashback", "invoices", "marketing", "crm", "team"].includes(id)),
    entitledModules: access.entitledModules,
    maxActiveOptionalModules: access.maxActiveOptionalModules,
    paymentId: access.subscription.lastPaymentId,
    message: access.status === "expired" ? "Your access has expired. Subscribe to restore access; your data remains saved." : undefined,
  });
};

export const getBusinessSubscriptionEntitlements: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const access = await getBusinessEntitlements(businessId);
  res.json({
    plan: access.subscription.plan,
    status: access.status,
    entitledModules: access.entitledModules,
    maxActiveOptionalModules: access.maxActiveOptionalModules,
    selectedModules: access.selectedModules,
    coreModules: access.coreModules,
    optionalModules: access.optionalModules,
    remainingDays: access.remainingDays,
    endsAt: access.endsAt,
  });
};

export const startBusinessFreeTrial: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const business = await Business.findOne().where("_id").equals(businessId).select("activeModules");
  if (!business) throw new ApiError(404, "Business not found");
  const existed = await BusinessPlanSubscription.exists({ businessId });
  const subscription = await startBusinessTrial(businessId, business.activeModules ?? []);
  if (!existed) await SubscriptionAuditLog.create({
    businessId,
    userId: req.auth!.userId,
    eventType: "trial_initialized",
    metadata: { trialStartedAt: subscription.trialStartedAt, trialEndsAt: subscription.trialEndsAt },
  });
  res.json({ plan: subscription.plan, status: subscription.status, trialStartedAt: subscription.trialStartedAt, trialEndsAt: subscription.trialEndsAt });
};

export const selectBusinessSubscriptionModules: RequestHandler = async (req, res) => {
  const { businessId, userId } = requireBusinessAdmin(req);
  const parsed = moduleSelectionSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Feature selection is not required for the EarnStack subscription", "INVALID_MODULE_SELECTION");
  res.json(await chooseBusinessModules(businessId, parsed.data.modules, userId));
};

export const validateBusinessPromotion: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const parsed = promoValidateSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Select a paid plan and billing period and enter a valid promo code");
  const promotion = await findEligiblePromotion(businessId, parsed.data.plan, parsed.data.billingPeriod, parsed.data.code);
  res.json({
    code: promotion.promotion.code,
    name: promotion.promotion.name,
    originalAmount: promotion.originalAmount,
    discountAmount: promotion.discountAmount,
    finalAmount: promotion.finalAmount,
    currency: "NGN",
    eligiblePlans: promotion.promotion.eligiblePlans,
    eligibleBillingPeriods: promotion.promotion.eligibleBillingPeriods,
  });
};

export const getBusinessPromotionEligibility: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const now = new Date();
  const [promotions, redeemedPromotions, businessSubscription, hasVerifiedPayment] = await Promise.all([
    SubscriptionPromotion.find({ status: "active", showToEligibleUsers: true, $or: [{ startsAt: { $exists: false } }, { startsAt: { $lte: now } }], $and: [{ $or: [{ endsAt: { $exists: false } }, { endsAt: { $gt: now } }] }] }).lean(),
    SubscriptionPromotionRedemption.find({ businessId }).select("promotionId").lean(),
    BusinessPlanSubscription.findOne({ businessId }).select("plan status"),
    SubscriptionPayment.exists({ businessId, status: "success" }),
  ]);
  const redeemedIds = new Set(redeemedPromotions.map((item) => item.promotionId.toString()));
  const redemptionCounts = await SubscriptionPromotionRedemption.aggregate([
    { $match: { promotionId: { $in: promotions.map((promotion) => promotion._id) } } },
    { $group: { _id: "$promotionId", count: { $sum: 1 } } },
  ]);
  const redemptionCountById = new Map(redemptionCounts.map((item: { _id: mongoose.Types.ObjectId; count: number }) => [item._id.toString(), item.count]));
  const available = [];
  for (const promotion of promotions) {
    if (redeemedIds.has(promotion._id.toString())) continue;
    if (promotion.newBusinessOnly && hasVerifiedPayment) continue;
    if (promotion.existingSubscriberOnly
      && (!businessSubscription || businessSubscription.status !== "active"
        || !["basic", "business"].includes(businessSubscription.plan))) continue;
    const redemptionCount = redemptionCountById.get(promotion._id.toString()) ?? 0;
    if (promotion.maxRedemptions !== undefined && redemptionCount >= promotion.maxRedemptions) continue;
    const eligibleOffers = promotion.eligiblePlans.filter((plan) => plan === "basic").flatMap((plan) => promotion.eligibleBillingPeriods
      .filter((billingPeriod) => {
        const originalAmount = getPrice(plan, billingPeriod);
        if (promotion.minimumPurchaseAmount !== undefined && originalAmount < promotion.minimumPurchaseAmount) return false;
        const discountedPrice = calculatePromotionalPrice(promotion, plan, billingPeriod, originalAmount);
        return typeof discountedPrice === "number" && discountedPrice >= 1 && discountedPrice < originalAmount;
      })
      .map((billingPeriod) => `${plan}:${billingPeriod}`));
    if (!eligibleOffers.length) continue;
    available.push({
      code: promotion.code,
      name: promotion.name,
      description: promotion.description,
      headline: promotion.headline,
      supportingText: promotion.supportingText,
      ctaLabel: promotion.ctaLabel,
      terms: promotion.terms,
      showBanner: promotion.showBanner,
      endsAt: promotion.endsAt,
      eligibleOffers,
      yearlyPrices: promotion.fixedPrices,
    });
  }
  res.json({
    eligible: available.length > 0,
    promotions: available,
  });
};

export const getPublicSubscriptionPromotions: RequestHandler = async (_req, res) => {
  const now = new Date();
  const promotions = await SubscriptionPromotion.find({
    status: "active",
    showToEligibleUsers: true,
    showBanner: true,
    $and: [
      { $or: [{ startsAt: { $exists: false } }, { startsAt: { $lte: now } }] },
      { $or: [{ endsAt: { $exists: false } }, { endsAt: { $gt: now } }] },
    ],
  }).lean();
  const redemptionCounts = await SubscriptionPromotionRedemption.aggregate([
    { $match: { promotionId: { $in: promotions.map((promotion) => promotion._id) } } },
    { $group: { _id: "$promotionId", count: { $sum: 1 } } },
  ]);
  const counts = new Map(redemptionCounts.map((item: { _id: mongoose.Types.ObjectId; count: number }) => [item._id.toString(), item.count]));
  res.json({
    promotions: promotions.flatMap((promotion) => {
      const redemptions = counts.get(promotion._id.toString()) ?? 0;
      if (promotion.maxRedemptions !== undefined && redemptions >= promotion.maxRedemptions) return [];
      const offers = promotion.eligiblePlans.filter((plan) => plan === "basic").flatMap((plan) => promotion.eligibleBillingPeriods.flatMap((billingPeriod) => {
        const originalAmount = getPrice(plan, billingPeriod);
        if (promotion.minimumPurchaseAmount !== undefined && originalAmount < promotion.minimumPurchaseAmount) return [];
        const finalAmount = calculatePromotionalPrice(promotion, plan, billingPeriod, originalAmount);
        if (typeof finalAmount !== "number" || finalAmount < 1 || finalAmount >= originalAmount) return [];
        return [{ plan, billingPeriod, originalAmount, finalAmount }];
      }));
      if (!offers.length) return [];
      return [{
        code: promotion.code,
        name: promotion.name,
        description: promotion.description,
        headline: promotion.headline,
        supportingText: promotion.supportingText,
        terms: promotion.terms,
        endsAt: promotion.endsAt,
        offers,
      }];
    }),
  });
};

export const initializeBusinessSubscriptionCheckout: RequestHandler = async (req, res) => {
  const { businessId, userId } = requireBusinessAdmin(req);
  const parsed = initializeSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Choose a billing period for the EarnStack subscription");
  if (!env.PAYSTACK_SECRET_KEY) throw new ApiError(503, "Online subscription payments are not configured", "PAYSTACK_NOT_CONFIGURED");
  const selectedModules = getPlanSelection(parsed.data.plan, parsed.data.modules);
  const access = await getBusinessEntitlements(businessId);
  if (access.status === "suspended") throw new ApiError(403, "This business subscription is suspended", "SUBSCRIPTION_SUSPENDED");
  const user = await User.findOne().where("_id").equals(userId).select("email");
  if (!user?.email) throw new ApiError(400, "A verified account email is required for subscription checkout", "SUBSCRIPTION_EMAIL_REQUIRED");

  const originalAmount = getPrice(parsed.data.plan, parsed.data.billingPeriod);
  let finalAmount = originalAmount;
  let discountAmount = 0;
  let promotionCode: string | undefined;
  if (parsed.data.promoCode?.trim()) {
    const promotion = await findEligiblePromotion(businessId, parsed.data.plan, parsed.data.billingPeriod, parsed.data.promoCode.trim().toUpperCase());
    finalAmount = promotion.finalAmount;
    discountAmount = promotion.discountAmount;
    promotionCode = promotion.promotion.code;
  }

  const reference = `es_sub_${randomBytes(24).toString("hex")}`;
  const payment = await SubscriptionPayment.create({
    businessId,
    userId,
    subscriptionId: access.subscription._id,
    plan: parsed.data.plan,
    billingPeriod: parsed.data.billingPeriod,
    selectedModules,
    originalAmount,
    discountAmount,
    finalAmount,
    currency: "NGN",
    promoCode: promotionCode,
    reference,
    status: "pending",
    expiresAt: new Date(Date.now() + 30 * 60_000),
  });

  try {
    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount: finalAmount * 100,
        currency: "NGN",
        reference,
        callback_url: `${env.CLIENT_APP_URL}/payment/callback`,
        metadata: {
          subscriptionPaymentId: payment._id.toString(),
          businessId,
          plan: parsed.data.plan,
          billingPeriod: parsed.data.billingPeriod,
          promoCode: promotionCode ?? "",
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json() as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string; access_code?: string; reference?: string };
    };
    if (!response.ok || !result.status || result.data?.reference !== reference || !result.data.authorization_url) {
      await SubscriptionPayment.updateOne({ _id: payment._id, status: "pending" }, { $set: { status: "failed" } });
      throw new ApiError(502, "Payment checkout could not be initialized. Please try again.", "PAYSTACK_INITIALIZATION_FAILED");
    }
    payment.authorizationUrl = result.data.authorization_url;
    await payment.save();
    await SubscriptionAuditLog.create({
      businessId,
      userId,
      eventType: "subscription_checkout_started",
      metadata: { paymentId: payment._id.toString(), plan: payment.plan, billingPeriod: payment.billingPeriod, reference },
    });
    res.status(201).json({
      paymentId: payment._id,
      reference,
      authorizationUrl: result.data.authorization_url,
      originalAmount,
      discountAmount,
      finalAmount,
      currency: "NGN",
      promoCode: promotionCode,
      expiresAt: payment.expiresAt,
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    await SubscriptionPayment.updateOne({ _id: payment._id, status: "pending" }, { $set: { status: "pending_verification" } });
    throw new ApiError(502, "Payment provider is temporarily unavailable. Your subscription has not changed; please retry.", "PAYSTACK_UNAVAILABLE");
  }
};

type PaystackVerification = {
  status?: boolean;
  data?: {
    status?: string;
    reference?: string;
    amount?: number;
    currency?: string;
    id?: number;
    metadata?: Record<string, unknown> | string;
  };
};

async function getVerifiedPaystackTransaction(reference: string): Promise<NonNullable<PaystackVerification["data"]>> {
  if (!env.PAYSTACK_SECRET_KEY) throw new ApiError(503, "Online subscription payments are not configured", "PAYSTACK_NOT_CONFIGURED");
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new ApiError(502, "Payment verification is temporarily unavailable", "PAYMENT_VERIFICATION_UNAVAILABLE");
  let result: PaystackVerification;
  try {
    result = await response.json() as PaystackVerification;
  } catch {
    throw new ApiError(502, "Payment verification is temporarily unavailable", "PAYMENT_VERIFICATION_UNAVAILABLE");
  }
  if (!result.status || !result.data) throw new ApiError(502, "Payment verification is temporarily unavailable", "PAYMENT_VERIFICATION_UNAVAILABLE");
  return result.data;
}

function metadataObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch { return null; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function completeVerifiedSubscriptionPayment(paymentId: string, providerTransactionId: string | undefined) {
  const payment = await SubscriptionPayment.findOne().where("_id").equals(paymentId);
  if (!payment) throw new ApiError(404, "Subscription payment not found");
  if (payment.status === "success") return payment;
  if (payment.status !== "verified") throw new ApiError(409, "Payment is not verified yet", "PAYMENT_NOT_VERIFIED");

  if (payment.promoCode) {
    const promotion = await SubscriptionPromotion.findOne({ code: payment.promoCode });
    if (!promotion) throw new ApiError(409, "The promotion record for this verified payment could not be found", "PROMOTION_RECORD_MISSING");
    try {
      await SubscriptionPromotionRedemption.updateOne(
        { promotionId: promotion._id, businessId: payment.businessId },
        { $setOnInsert: {
          promotionId: promotion._id,
          businessId: payment.businessId,
          paymentId: payment._id,
          subscriptionId: payment.subscriptionId,
          code: payment.promoCode,
          plan: payment.plan,
          originalAmount: payment.originalAmount,
          discountedAmount: payment.finalAmount,
          amountSaved: payment.discountAmount,
          reference: payment.reference,
          redeemedAt: payment.verifiedAt ?? new Date(),
        } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const redemption = await SubscriptionPromotionRedemption.findOne({ promotionId: promotion._id, businessId: payment.businessId });
    if (!redemption || redemption.paymentId.toString() !== payment._id.toString()) {
      throw new ApiError(409, "This business has already redeemed the promotion", "PROMOTION_ALREADY_REDEEMED");
    }
  }

  const startedAt = payment.paidAt ?? payment.verifiedAt ?? new Date();
  const currentPeriodEndsAt = addCalendarPeriod(startedAt, payment.billingPeriod);
  const subscription = await BusinessPlanSubscription.findOneAndUpdate(
    { _id: payment.subscriptionId, businessId: payment.businessId },
    {
      $set: {
        plan: payment.plan,
        status: "active",
        billingPeriod: payment.billingPeriod,
        currentPeriodStartedAt: startedAt,
        currentPeriodEndsAt,
        selectedModules: payment.selectedModules,
        cancelAtPeriodEnd: false,
        lastPaymentId: payment._id,
      },
    },
    { new: true, includeResultMetadata: false },
  );
  if (!subscription) throw new ApiError(404, "Business subscription not found");
  const business = await Business.findOne().where("_id").equals(payment.businessId);
  if (!business) throw new ApiError(404, "Business not found");
  // Keep legacy module records intact in storage, but only activate the current
  // product set for customers using the unified subscription.
  business.activeModules = [...new Set(CORE_SUBSCRIPTION_MODULES)];
  await business.save();
  payment.status = "success";
  payment.providerTransactionId = providerTransactionId;
  payment.paidAt = startedAt;
  await payment.save();
  await SubscriptionAuditLog.create({
    businessId: payment.businessId,
    userId: payment.userId,
    eventType: "subscription_payment_verified",
    metadata: { paymentId: payment._id.toString(), reference: payment.reference, plan: payment.plan, billingPeriod: payment.billingPeriod, promoCode: payment.promoCode },
  });
  return payment;
}

async function verifyPaymentForBusiness(reference: string, businessId: string) {
  const payment = await SubscriptionPayment.findOne({ reference, businessId });
  if (!payment) throw new ApiError(404, "Subscription payment not found", "SUBSCRIPTION_PAYMENT_NOT_FOUND");
  if (payment.status === "success") return payment;
  if (payment.status === "failed" || payment.status === "expired") throw new ApiError(400, "This subscription payment was not completed", "SUBSCRIPTION_PAYMENT_NOT_SUCCESSFUL");
  const verified = await getVerifiedPaystackTransaction(reference);
  const metadata = metadataObject(verified.metadata);
  if (
    !metadata
    || metadata.subscriptionPaymentId !== payment._id.toString()
    || metadata.businessId !== payment.businessId.toString()
    || metadata.plan !== payment.plan
    || metadata.billingPeriod !== payment.billingPeriod
    || metadata.promoCode !== (payment.promoCode ?? "")
    || verified.status !== "success"
    || verified.reference !== payment.reference
    || verified.amount !== payment.finalAmount * 100
    || verified.currency !== payment.currency
  ) {
    if (verified.status === "failed" || verified.status === "abandoned") {
      payment.status = "failed";
      await payment.save();
      await SubscriptionAuditLog.create({ businessId, userId: payment.userId, eventType: "subscription_payment_failed", metadata: { paymentId: payment._id.toString(), reference } });
    } else {
      payment.status = "pending_verification";
      await payment.save();
    }
    throw new ApiError(400, "Payment could not be verified against this subscription", "PAYMENT_VERIFICATION_MISMATCH");
  }
  payment.status = "verified";
  payment.verifiedAt = new Date();
  payment.providerTransactionId = verified.id === undefined ? undefined : String(verified.id);
  payment.paidAt = payment.verifiedAt;
  await payment.save();
  return completeVerifiedSubscriptionPayment(payment._id.toString(), payment.providerTransactionId);
}

export const verifyBusinessSubscriptionCheckout: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "A valid payment reference is required");
  const payment = await verifyPaymentForBusiness(parsed.data.reference, businessId);
  res.json({
    status: payment.status,
    plan: payment.plan,
    billingPeriod: payment.billingPeriod,
    amount: payment.finalAmount,
    currency: payment.currency,
    paidAt: payment.paidAt,
  });
};

export const handlePaystackSubscriptionWebhook: RequestHandler = async (req, res) => {
  const signature = req.header("x-paystack-signature") ?? "";
  const rawBody = req.rawBody;
  if (!env.PAYSTACK_SECRET_KEY || !rawBody || !signature) throw new ApiError(401, "Invalid payment webhook signature", "INVALID_WEBHOOK_SIGNATURE");
  const expected = createHmac("sha512", env.PAYSTACK_SECRET_KEY).update(rawBody).digest();
  const supplied = Buffer.from(signature, "hex");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new ApiError(401, "Invalid payment webhook signature", "INVALID_WEBHOOK_SIGNATURE");
  }
  const payload = req.body as { event?: unknown; data?: { reference?: unknown } };
  if (payload.event !== "charge.success" || typeof payload.data?.reference !== "string") {
    res.status(200).json({ received: true, ignored: true });
    return;
  }
  const payment = await SubscriptionPayment.findOne({ reference: payload.data.reference });
  if (!payment) {
    res.status(200).json({ received: true, ignored: true });
    return;
  }
  try {
    await verifyPaymentForBusiness(payment.reference, payment.businessId.toString());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    res.status(503).json({ received: false, message: "Payment verification is pending" });
    return;
  }
  res.status(200).json({ received: true });
};

export const listBusinessSubscriptionPayments: RequestHandler = async (req, res) => {
  const { businessId } = requireBusinessAdmin(req);
  const payments = await SubscriptionPayment.find({ businessId })
    .select("plan billingPeriod originalAmount discountAmount finalAmount currency promoCode reference status expiresAt verifiedAt paidAt createdAt")
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json({ payments });
};

export const cancelBusinessSubscriptionRenewal: RequestHandler = async (req, res) => {
  const { businessId, userId } = requireBusinessAdmin(req);
  const subscription = await BusinessPlanSubscription.findOneAndUpdate(
    { businessId, status: "active" },
    { $set: { cancelAtPeriodEnd: true } },
    { new: true, includeResultMetadata: false },
  );
  if (!subscription || !subscription.currentPeriodEndsAt) throw new ApiError(409, "There is no active paid subscription to cancel", "NO_ACTIVE_PAID_SUBSCRIPTION");
  await SubscriptionAuditLog.create({ businessId, userId, eventType: "subscription_cancelled_at_period_end", metadata: { endsAt: subscription.currentPeriodEndsAt } });
  res.json({ status: subscription.status, cancelAtPeriodEnd: true, currentPeriodEndsAt: subscription.currentPeriodEndsAt, automaticCharges: false });
};

export const expireSubscriptions: RequestHandler = async (_req, res) => {
  const now = new Date();
  const [trials, paid] = await Promise.all([
    BusinessPlanSubscription.updateMany({ plan: "free", status: "trialing", trialEndsAt: { $lte: now } }, { $set: { status: "expired" } }),
    BusinessPlanSubscription.updateMany({ plan: { $in: ["basic", "business"] }, status: { $in: ["active", "cancelled"] }, currentPeriodEndsAt: { $lte: now } }, { $set: { status: "expired" } }),
  ]);
  res.json({ expired: trials.modifiedCount + paid.modifiedCount });
};

export async function verifyWebhookSignatureForTest(rawBody: Buffer, signature: string, secret: string): Promise<boolean> {
  const expected = createHmac("sha512", secret).update(rawBody).digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
