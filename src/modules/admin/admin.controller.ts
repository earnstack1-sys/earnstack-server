import type { RequestHandler } from "express";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Business } from "../../models/Business.js";
import { User } from "../../models/User.js";
import { BusinessPlanSubscription } from "../../models/BusinessPlanSubscription.js";
import { SubscriptionPayment } from "../../models/SubscriptionPayment.js";
import { SubscriptionPromotion } from "../../models/SubscriptionPromotion.js";
import { SubscriptionPromotionRedemption } from "../../models/SubscriptionPromotionRedemption.js";
import { Invoice } from "../../models/Invoice.js";
import { Product } from "../../models/Product.js";
import { InventoryBalance } from "../../models/InventoryBalance.js";
import { StoreOrder } from "../../models/StoreOrder.js";
import { Expense } from "../../models/Expense.js";
import { WalletTransaction } from "../../models/WalletTransaction.js";
import { AuthSession } from "../../models/AuthSession.js";
import { BUSINESS_MODULES, DEFAULT_BUSINESS_MODULES } from "../../config/business-module-registry.js";
import { getPrice, type BillingPeriod, type PaidPlan } from "../../config/subscription-plans.js";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { PlatformAdministrator, PlatformAdminAudit, PlatformAdminSession } from "./admin.models.js";
import { ADMIN_PERMISSIONS, canAdmin } from "./admin.permissions.js";
import { writeAdminAudit } from "./admin.audit.js";

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
});
const promotionStatusSchema = z.enum(["draft", "active", "paused", "inactive"]);
const administratorCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(16).max(128),
  role: z.enum(["ADMIN", "SUPPORT_ADMIN"]),
});
const promotionRuleSchema = z.object({
  plan: z.enum(["basic", "business"]),
  billingPeriod: z.enum(["monthly", "quarterly", "yearly"]),
  type: z.enum(["fixed_price", "percentage", "fixed_amount"]),
  value: z.number().finite().min(0),
});
const promotionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9_-]+$/).transform((value) => value.toUpperCase()),
  description: z.string().trim().min(1).max(500),
  status: promotionStatusSchema.default("draft"),
  eligiblePlans: z.array(z.enum(["basic", "business"])).min(1),
  eligibleBillingPeriods: z.array(z.enum(["monthly", "quarterly", "yearly"])).min(1),
  discountRules: z.array(promotionRuleSchema).min(1),
  headline: z.string().trim().max(180).optional(),
  supportingText: z.string().trim().max(500).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  terms: z.string().trim().max(5000).optional(),
  internalNotes: z.string().trim().max(2000).optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
  maxRedemptions: z.number().int().positive().optional(),
  maxRedemptionsPerBusiness: z.number().int().min(1).max(1).default(1),
  minimumPurchaseAmount: z.number().finite().min(0).optional(),
  showToEligibleUsers: z.boolean().default(true),
  showModal: z.boolean().default(false),
  showBanner: z.boolean().default(true),
  newBusinessOnly: z.boolean().default(false),
  existingSubscriberOnly: z.boolean().default(false),
}).refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
  message: "The promotion end date must be after its start date",
}).refine((value) => value.discountRules.every((rule) =>
  value.eligiblePlans.includes(rule.plan) && value.eligibleBillingPeriods.includes(rule.billingPeriod),
), {
  message: "Each discount rule must match an eligible plan and billing period",
}).refine((value) => new Set(value.discountRules.map((rule) => `${rule.plan}:${rule.billingPeriod}`)).size === value.discountRules.length, {
  message: "Each plan and billing period can have only one discount rule",
});

function escapedRegex(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

function pagination(query: Record<string, unknown>) {
  const parsed = pageSchema.safeParse(query);
  if (!parsed.success) throw new ApiError(400, "Invalid page, page size, or search term", "INVALID_ADMIN_QUERY");
  return parsed.data;
}

function promotionStatus(promotion: {
  status: string;
  startsAt?: Date;
  endsAt?: Date;
  maxRedemptions?: number;
}, redemptions: number): string {
  const now = new Date();
  if (promotion.status !== "active") return promotion.status;
  if (promotion.startsAt && promotion.startsAt > now) return "scheduled";
  if (promotion.endsAt && promotion.endsAt <= now) return "expired";
  if (promotion.maxRedemptions !== undefined && redemptions >= promotion.maxRedemptions) return "exhausted";
  return "active";
}

function promotionValues(input: z.infer<typeof promotionSchema>) {
  const fixedPrices: Partial<Record<PaidPlan, number>> = {};
  for (const rule of input.discountRules) {
    if (rule.type === "fixed_price" && rule.billingPeriod === "yearly") fixedPrices[rule.plan] = rule.value;
  }
  return { ...input, code: input.code, fixedPrices };
}

export const getAdminDashboard: RequestHandler = async (req, res) => {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [
    totalBusinesses,
    activeBusinesses,
    suspendedBusinesses,
    newBusinessesThisMonth,
    totalUsers,
    activeUsers,
    subscriptionsByPlan,
    subscriptionsByStatus,
    verifiedPayments,
    monthRevenue,
    pendingPayments,
    failedPayments,
    totalPromotions,
    recentBusinesses,
    recentPayments,
    recentAudit,
  ] = await Promise.all([
    Business.countDocuments(),
    Business.countDocuments({ status: "active", isActive: { $ne: false }, platformBlocked: { $ne: true } }),
    Business.countDocuments({ $or: [{ status: "blocked" }, { platformBlocked: true }] }),
    Business.countDocuments({ createdAt: { $gte: monthStart } }),
    User.countDocuments(),
    User.countDocuments({ status: "active" }),
    BusinessPlanSubscription.aggregate([{ $group: { _id: "$plan", count: { $sum: 1 } } }]),
    BusinessPlanSubscription.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    SubscriptionPayment.aggregate([{ $match: { status: "success" } }, { $group: { _id: null, amount: { $sum: "$finalAmount" }, count: { $sum: 1 } } }]),
    SubscriptionPayment.aggregate([{ $match: { status: "success", paidAt: { $gte: monthStart } } }, { $group: { _id: null, amount: { $sum: "$finalAmount" }, count: { $sum: 1 } } }]),
    SubscriptionPayment.countDocuments({ status: { $in: ["pending", "pending_verification", "verified", "processing"] } }),
    SubscriptionPayment.countDocuments({ status: "failed" }),
    SubscriptionPromotion.countDocuments(),
    Business.find().sort({ createdAt: -1 }).limit(8).select("name email businessCategory status createdAt").lean(),
    SubscriptionPayment.find({ status: "success" }).sort({ paidAt: -1 }).limit(8).select("businessId plan billingPeriod finalAmount currency reference paidAt").lean(),
    PlatformAdminAudit.find().sort({ createdAt: -1 }).limit(10).select("adminEmail action resourceType resourceId createdAt").lean(),
  ]);
  const counts = (items: Array<{ _id: string; count: number }>) =>
    Object.fromEntries(items.map((item) => [item._id, item.count]));
  res.json({
    platform: { totalBusinesses, activeBusinesses, suspendedBusinesses, newBusinessesThisMonth, totalUsers, activeUsers },
    subscriptions: {
      plans: counts(subscriptionsByPlan),
      statuses: counts(subscriptionsByStatus),
      expiringSoon: await BusinessPlanSubscription.countDocuments({
        status: { $in: ["active", "trialing"] },
        $or: [
          { trialEndsAt: { $gt: now, $lte: new Date(now.getTime() + 7 * 86_400_000) } },
          { currentPeriodEndsAt: { $gt: now, $lte: new Date(now.getTime() + 7 * 86_400_000) } },
        ],
      }),
    },
    revenue: {
      verifiedTotal: verifiedPayments[0]?.amount ?? 0,
      verifiedPayments: verifiedPayments[0]?.count ?? 0,
      thisMonth: monthRevenue[0]?.amount ?? 0,
      pendingPayments,
      failedPayments,
    },
    promotions: { total: totalPromotions },
    recentBusinesses,
    recentPayments,
    recentAudit,
    generatedAt: now,
  });
};

export const listAdminBusinesses: RequestHandler = async (req, res) => {
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  if (q) filter.$or = [{ name: escapedRegex(q) }, { email: escapedRegex(q) }];
  const [businesses, total] = await Promise.all([
    Business.find().where(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select("name email ownerId businessCategory state currency activeModules status isActive platformBlocked createdAt updatedAt").lean(),
    Business.countDocuments(filter),
  ]);
  const ownerIds = businesses.map((business) => business.ownerId);
  const [owners, subscriptions, staffCounts] = await Promise.all([
    User.find().where("_id").in(ownerIds).select("name email").lean(),
    BusinessPlanSubscription.find().where("businessId").in(businesses.map((business) => business._id)).select("businessId plan status trialEndsAt currentPeriodEndsAt").lean(),
    User.aggregate([{ $match: { businessId: { $in: businesses.map((business) => business._id) } } }, { $group: { _id: "$businessId", count: { $sum: 1 } } }]),
  ]);
  const ownerMap = new Map(owners.map((owner) => [owner._id.toString(), { name: owner.name, email: owner.email }]));
  const subscriptionMap = new Map(subscriptions.map((sub) => [sub.businessId.toString(), sub]));
  const staffMap = new Map(staffCounts.map((count: { _id: mongoose.Types.ObjectId; count: number }) => [count._id.toString(), count.count]));
  res.json({
    businesses: businesses.map((business) => ({
      ...business,
      owner: ownerMap.get(business.ownerId.toString()) ?? null,
      subscription: subscriptionMap.get(business._id.toString()) ?? null,
      usersCount: staffMap.get(business._id.toString()) ?? 0,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

export const getAdminBusiness: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.businessId)) throw new ApiError(400, "Invalid business ID");
  const business = await Business.findOne().where("_id").equals(req.params.businessId)
    .select("-__v").lean();
  if (!business) throw new ApiError(404, "Business not found");
  const [owner, users, subscription, payments, redemptions, invoices, products, inventory, orders, expenses, walletTransactions] = await Promise.all([
    User.findOne().where("_id").equals(business.ownerId).select("name email phone role status createdAt").lean(),
    User.find().where("businessId").equals(business._id).select("name email phone role staffRole status createdAt").sort({ createdAt: -1 }).limit(100).lean(),
    BusinessPlanSubscription.findOne({ businessId: business._id }).lean(),
    SubscriptionPayment.find().where("businessId").equals(business._id).sort({ createdAt: -1 }).limit(50)
      .select("plan billingPeriod originalAmount discountAmount finalAmount currency promoCode reference status providerTransactionId paidAt createdAt").lean(),
    SubscriptionPromotionRedemption.find().where("businessId").equals(business._id).sort({ redeemedAt: -1 }).limit(50).lean(),
    Invoice.find().where("businessId").equals(business._id).sort({ createdAt: -1 }).limit(100)
      .select("invoiceNumber title documentKind customerSnapshot issueDate dueDate currency total amountPaid amountDue documentStatus paymentStatus createdAt").lean(),
    Product.find().where("businessId").equals(business._id).sort({ createdAt: -1 }).limit(100)
      .select("name sku productType status sellingPrice trackInventory storefront createdAt").lean(),
    InventoryBalance.find().where("businessId").equals(business._id).sort({ updatedAt: -1 }).limit(100)
      .select("productId warehouseId quantityOnHand averageCost inventoryValue updatedAt").lean(),
    StoreOrder.find().where("businessId").equals(business._id).sort({ createdAt: -1 }).limit(100)
      .select("orderNumber status paymentStatus paymentMethod total currency customer delivery.method createdAt").lean(),
    Expense.find().where("businessId").equals(business._id).sort({ expenseDate: -1 }).limit(100)
      .select("reference title amount taxAmount paidTotal currency expenseDate dueDate payee status createdAt").lean(),
    WalletTransaction.find().where("businessId").equals(business._id).sort({ createdAt: -1 }).limit(100)
      .select("customerId type amount cashbackAmount description createdAt").lean(),
  ]);
  res.json({
    business,
    owner,
    users,
    subscription,
    payments,
    promotionRedemptions: redemptions,
    invoices,
    products,
    inventory,
    storeOrders: orders,
    expenses,
    walletTransactions,
  });
};

export const updateAdminBusinessSuspension: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.businessId)) throw new ApiError(400, "Invalid business ID");
  const parsed = z.object({ status: z.enum(["active", "suspended"]), reason: z.string().trim().min(3).max(1000) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Status and reason are required");
  const business = await Business.findOne().where("_id").equals(req.params.businessId);
  if (!business) throw new ApiError(404, "Business not found");
  const previousStatus = business.adminSuspendedAt ? "suspended" : "active";
  if (parsed.data.status === "suspended") {
    business.adminSuspendedAt = new Date();
    business.adminSuspensionReason = parsed.data.reason;
  } else {
    business.adminSuspendedAt = undefined;
    business.adminSuspensionReason = undefined;
  }
  await business.save();
  await writeAdminAudit(req, {
    action: `business.${parsed.data.status === "suspended" ? "suspended" : "reactivated"}`,
    resourceType: "business",
    resourceId: business._id.toString(),
    businessId: business._id,
    previousValue: { status: previousStatus },
    newValue: { status: parsed.data.status },
    reason: parsed.data.reason,
  });
  res.json({ businessId: business._id.toString(), status: parsed.data.status });
};

export const revokeAdminUserSessions: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) throw new ApiError(400, "Invalid user ID");
  const parsed = z.object({ reason: z.string().trim().min(3).max(1000) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "A reason is required to revoke user sessions");
  const user = await User.findOne().where("_id").equals(req.params.userId).select("name email businessId");
  if (!user) throw new ApiError(404, "User not found");
  const result = await AuthSession.updateMany(
    { userId: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  await writeAdminAudit(req, {
    action: "user.sessions_revoked",
    resourceType: "user",
    resourceId: user._id.toString(),
    businessId: user.businessId,
    newValue: { revokedSessions: result.modifiedCount },
    reason: parsed.data.reason,
  });
  res.json({ revokedSessions: result.modifiedCount });
};

export const updateAdminSubscriptionStatus: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.businessId)) throw new ApiError(400, "Invalid business ID");
  const parsed = z.object({
    status: z.enum(["trialing", "active", "past_due", "expired", "suspended"]),
    reason: z.string().trim().min(3).max(1000),
  }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Status and reason are required");
  const subscription = await BusinessPlanSubscription.findOne().where("businessId").equals(req.params.businessId);
  if (!subscription) throw new ApiError(404, "Subscription not found");
  if (parsed.data.status === "active") {
    if (!["basic", "business"].includes(subscription.plan) || !subscription.lastPaymentId
      || !(await SubscriptionPayment.exists({ _id: subscription.lastPaymentId, businessId: subscription.businessId, status: "success" }))) {
      throw new ApiError(409, "A paid subscription cannot be activated without its verified payment record", "VERIFIED_PAYMENT_REQUIRED");
    }
  }
  if (parsed.data.status === "trialing"
    && (subscription.plan !== "free" || !subscription.trialEndsAt || subscription.trialEndsAt <= new Date())) {
    throw new ApiError(409, "A trial can only be restored before its original expiry date. The trial period will not be restarted.", "TRIAL_EXPIRED");
  }
  const previousStatus = subscription.status;
  subscription.status = parsed.data.status;
  await subscription.save();
  await writeAdminAudit(req, {
    action: "subscription.status_overridden",
    resourceType: "subscription",
    resourceId: subscription._id.toString(),
    businessId: subscription.businessId,
    previousValue: { status: previousStatus, plan: subscription.plan, currentPeriodEndsAt: subscription.currentPeriodEndsAt },
    newValue: { status: subscription.status, plan: subscription.plan, currentPeriodEndsAt: subscription.currentPeriodEndsAt },
    reason: parsed.data.reason,
  });
  res.json({ businessId: subscription.businessId.toString(), plan: subscription.plan, status: subscription.status });
};

export const listAdminUsers: RequestHandler = async (req, res) => {
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  if (q) filter.$or = [{ name: escapedRegex(q) }, { email: escapedRegex(q) }, { phone: escapedRegex(q) }];
  const [users, total] = await Promise.all([
    User.find().where(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select("name email phone role staffRole businessId status isVerified createdAt").lean(),
    User.countDocuments(filter),
  ]);
  const businessIds = [...new Set(users.map((user) => user.businessId?.toString()).filter((id): id is string => Boolean(id)))];
  const businesses = await Business.find().where("_id").in(businessIds).select("name email").lean();
  const businessMap = new Map(businesses.map((business) => [business._id.toString(), { id: business._id, name: business.name, email: business.email }]));
  res.json({
    users: users.map((user) => ({
      ...user,
      business: user.businessId ? businessMap.get(user.businessId.toString()) ?? null : null,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

export const getAdminUser: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) throw new ApiError(400, "Invalid user ID");
  const user = await User.findOne().where("_id").equals(req.params.userId)
    .select("name email phone role staffRole businessId status isVerified createdAt updatedAt").lean();
  if (!user) throw new ApiError(404, "User not found");
  const [business, sessions] = await Promise.all([
    user.businessId ? Business.findOne().where("_id").equals(user.businessId).select("name email status").lean() : null,
    (await import("../../models/AuthSession.js")).AuthSession.find().where("userId").equals(user._id).select("createdAt expiresAt revokedAt").sort({ createdAt: -1 }).limit(20).lean(),
  ]);
  res.json({ user, business, sessions });
};

export const listAdminSubscriptions: RequestHandler = async (req, res) => {
  const { page, limit } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  if (typeof req.query.plan === "string" && ["free", "basic", "business"].includes(req.query.plan)) filter.plan = req.query.plan;
  if (typeof req.query.status === "string" && ["trialing", "active", "past_due", "pending_payment", "expired", "cancelled", "suspended"].includes(req.query.status)) filter.status = req.query.status;
  const [subscriptions, total] = await Promise.all([
    BusinessPlanSubscription.find().where(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    BusinessPlanSubscription.countDocuments(filter),
  ]);
  const businessIds = subscriptions.map((sub) => sub.businessId);
  const [businesses, payments] = await Promise.all([
    Business.find().where("_id").in(businessIds).select("name email ownerId").lean(),
    SubscriptionPayment.find().where("_id").in(subscriptions.map((sub) => sub.lastPaymentId).filter(Boolean))
      .select("reference finalAmount status promoCode").lean(),
  ]);
  const businessMap = new Map(businesses.map((business) => [business._id.toString(), business]));
  const paymentMap = new Map(payments.map((payment) => [payment._id.toString(), payment]));
  res.json({
    subscriptions: subscriptions.map((subscription) => {
      const business = businessMap.get(subscription.businessId.toString());
      const payment = subscription.lastPaymentId
        ? paymentMap.get(subscription.lastPaymentId.toString())
        : undefined;
      return {
        ...subscription,
        business,
        businessName: business?.name ?? "Business not found",
        businessEmail: business?.email ?? "Not available",
        planLabel: subscription.plan === "free" ? "Free trial" : subscription.plan,
        billingPeriodLabel: subscription.plan === "free" ? "Free trial" : subscription.billingPeriod ?? "—",
        periodEndsAt: subscription.plan === "free"
          ? subscription.trialEndsAt ?? subscription.currentPeriodEndsAt
          : subscription.currentPeriodEndsAt ?? subscription.trialEndsAt,
        latestPayment: payment
          ? `${payment.status} | ${payment.reference} | ${payment.finalAmount}`
          : subscription.lastPaymentId ? "Payment record not found" : "No payment recorded",
      };
    }),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

export const listAdminPayments: RequestHandler = async (req, res) => {
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  if (typeof req.query.status === "string" && ["pending", "processing", "pending_verification", "verified", "success", "failed", "expired"].includes(req.query.status)) filter.status = req.query.status;
  if (typeof req.query.businessId === "string" && mongoose.isValidObjectId(req.query.businessId)) filter.businessId = req.query.businessId;
  if (q) filter.reference = escapedRegex(q);
  const [payments, total] = await Promise.all([
    SubscriptionPayment.find().where(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select("businessId userId plan billingPeriod originalAmount discountAmount finalAmount currency promoCode reference providerTransactionId status verifiedAt paidAt createdAt").lean(),
    SubscriptionPayment.countDocuments(filter),
  ]);
  const businessIds = [...new Set(payments.map((payment) => payment.businessId.toString()))];
  const [businesses, users] = await Promise.all([
    Business.find().where("_id").in(businessIds).select("name email").lean(),
    User.find().where("_id").in(payments.map((payment) => payment.userId)).select("name email").lean(),
  ]);
  const businessMap = new Map(businesses.map((business) => [business._id.toString(), business]));
  const userMap = new Map(users.map((user) => [user._id.toString(), user]));
  res.json({
    payments: payments.map((payment) => ({
      ...payment,
      business: businessMap.get(payment.businessId.toString()) ?? null,
      user: userMap.get(payment.userId.toString()) ?? null,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

export const listAdminModules: RequestHandler = async (_req, res) => {
  const [usage, totalBusinesses] = await Promise.all([
    Business.aggregate([
      { $unwind: "$activeModules" },
      { $group: { _id: "$activeModules", businesses: { $sum: 1 } } },
    ]),
    Business.countDocuments(),
  ]);
  const usageMap = new Map(usage.map((item: { _id: string; businesses: number }) => [item._id, item.businesses]));
  res.json({
    modules: BUSINESS_MODULES.map((module) => ({
      ...module,
      core: DEFAULT_BUSINESS_MODULES.includes(module.id as typeof DEFAULT_BUSINESS_MODULES[number]),
      businessCount: module.systemManaged ? totalBusinesses : usageMap.get(module.id) ?? 0,
    })),
  });
};

export const listAdminPromotions: RequestHandler = async (req, res) => {
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const filter = q ? { $or: [{ code: escapedRegex(q) }, { name: escapedRegex(q) }] } : {};
  const [promotions, total] = await Promise.all([
    SubscriptionPromotion.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SubscriptionPromotion.countDocuments(filter),
  ]);
  const ids = promotions.map((promotion) => promotion._id);
  const redemptionCounts = await SubscriptionPromotionRedemption.aggregate([
    { $match: { promotionId: { $in: ids } } },
    { $group: { _id: "$promotionId", count: { $sum: 1 }, discount: { $sum: "$amountSaved" }, revenue: { $sum: "$discountedAmount" } } },
  ]);
  const statsMap = new Map(redemptionCounts.map((item: { _id: mongoose.Types.ObjectId; count: number; discount: number; revenue: number }) => [item._id.toString(), item]));
  res.json({
    promotions: promotions.map((promotion) => {
      const stats = statsMap.get(promotion._id.toString());
      const redemptions = stats?.count ?? 0;
      return {
        ...promotion,
        effectiveStatus: promotionStatus(promotion, redemptions),
        redemptions,
        discountGranted: stats?.discount ?? 0,
        verifiedRevenue: stats?.revenue ?? 0,
      };
    }),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

export const createAdminPromotion: RequestHandler = async (req, res) => {
  const parsed = promotionSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid promotion configuration", "INVALID_PROMOTION");
  for (const rule of parsed.data.discountRules) {
    const original = getPrice(rule.plan as PaidPlan, rule.billingPeriod as BillingPeriod);
    if (rule.type === "fixed_price" && (rule.value < 1 || rule.value >= original)) throw new ApiError(400, `${rule.plan} ${rule.billingPeriod} fixed price must be less than the regular price`);
    if (rule.type === "percentage" && (rule.value <= 0 || rule.value >= 100)) throw new ApiError(400, "Percentage discounts must be greater than 0 and less than 100");
    if (rule.type === "fixed_amount" && (rule.value < 1 || rule.value >= original)) throw new ApiError(400, "Fixed discounts must be less than the regular plan price");
  }
  if (await SubscriptionPromotion.exists({ code: parsed.data.code })) throw new ApiError(409, "A promotion with this code already exists", "PROMOTION_CODE_EXISTS");
  const promotion = await SubscriptionPromotion.create(promotionValues(parsed.data));
  await writeAdminAudit(req, {
    action: "promotion.created",
    resourceType: "promotion",
    resourceId: promotion._id.toString(),
    newValue: { code: promotion.code, name: promotion.name, status: promotion.status },
    reason: parsed.data.internalNotes,
  });
  res.status(201).json({ promotion });
};

export const updateAdminPromotion: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.promotionId)) throw new ApiError(400, "Invalid promotion ID");
  const parsed = promotionSchema.partial().safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid promotion configuration", "INVALID_PROMOTION");
  const promotion = await SubscriptionPromotion.findOne().where("_id").equals(req.params.promotionId);
  if (!promotion) throw new ApiError(404, "Promotion not found");
  if (parsed.data.status === "active" && !canAdmin(req.platformAdmin!, "promotions.activate")) {
    throw new ApiError(403, "You do not have permission to activate promotions", "ADMIN_PERMISSION_REQUIRED");
  }
  if (["paused", "inactive"].includes(parsed.data.status ?? "") && !canAdmin(req.platformAdmin!, "promotions.deactivate")) {
    throw new ApiError(403, "You do not have permission to deactivate promotions", "ADMIN_PERMISSION_REQUIRED");
  }
  const hadRedemptions = await SubscriptionPromotionRedemption.exists({ promotionId: promotion._id });
  const oldValue = { name: promotion.name, description: promotion.description, status: promotion.status, eligiblePlans: promotion.eligiblePlans, eligibleBillingPeriods: promotion.eligibleBillingPeriods, fixedPrices: promotion.fixedPrices, discountRules: promotion.discountRules };
  const patch = parsed.data;
  const eligiblePlans = patch.eligiblePlans ?? promotion.eligiblePlans;
  const eligibleBillingPeriods = patch.eligibleBillingPeriods ?? promotion.eligibleBillingPeriods;
  const discountRules = patch.discountRules ?? promotion.discountRules ?? [];
  if (discountRules.some((rule) => !eligiblePlans.includes(rule.plan) || !eligibleBillingPeriods.includes(rule.billingPeriod))) {
    throw new ApiError(400, "Each discount rule must match an eligible plan and billing period", "INVALID_PROMOTION_RULES");
  }
  if (new Set(discountRules.map((rule) => `${rule.plan}:${rule.billingPeriod}`)).size !== discountRules.length) {
    throw new ApiError(400, "Each plan and billing period can have only one discount rule", "INVALID_PROMOTION_RULES");
  }
  const unsettledPayments = await SubscriptionPayment.exists({
    promoCode: promotion.code,
    $or: [
      { status: { $in: ["processing", "pending_verification", "verified"] } },
      { status: "pending", expiresAt: { $gt: new Date() } },
    ],
  });
  if (patch.code && patch.code !== promotion.code && unsettledPayments) {
    throw new ApiError(409, "This code is attached to unsettled checkouts and cannot be changed until they are resolved.", "PROMOTION_HAS_PENDING_CHECKOUTS");
  }
  if (patch.code && patch.code !== promotion.code && await SubscriptionPromotion.exists({ code: patch.code })) throw new ApiError(409, "A promotion with this code already exists");
  if (patch.discountRules) {
    for (const rule of patch.discountRules) {
      const original = getPrice(rule.plan as PaidPlan, rule.billingPeriod as BillingPeriod);
      if ((rule.type === "fixed_price" && (rule.value < 1 || rule.value >= original))
        || (rule.type === "percentage" && (rule.value <= 0 || rule.value >= 100))
        || (rule.type === "fixed_amount" && (rule.value < 1 || rule.value >= original))) {
        throw new ApiError(400, `Invalid discount for ${rule.plan} ${rule.billingPeriod}`);
      }
    }
  }
  promotion.set(patch);
  if (patch.discountRules) {
    const fixedPrices: Partial<Record<PaidPlan, number>> = {};
    for (const rule of patch.discountRules) if (rule.type === "fixed_price" && rule.billingPeriod === "yearly") fixedPrices[rule.plan] = rule.value;
    promotion.fixedPrices = fixedPrices;
  }
  await promotion.save();
  const newValue = { name: promotion.name, description: promotion.description, status: promotion.status, eligiblePlans: promotion.eligiblePlans, eligibleBillingPeriods: promotion.eligibleBillingPeriods, fixedPrices: promotion.fixedPrices, discountRules: promotion.discountRules };
  await writeAdminAudit(req, {
    action: `promotion.${patch.status ?? "updated"}`,
    resourceType: "promotion",
    resourceId: promotion._id.toString(),
    previousValue: oldValue,
    newValue,
    reason: hadRedemptions ? "Promotion configuration updated; existing verified redemption records were preserved." : patch.internalNotes,
  });
  res.json({ promotion });
};

export const deleteAdminPromotion: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.promotionId)) throw new ApiError(400, "Invalid promotion ID");
  const promotion = await SubscriptionPromotion.findOne().where("_id").equals(req.params.promotionId);
  if (!promotion) throw new ApiError(404, "Promotion not found");
  const redemptions = await SubscriptionPromotionRedemption.countDocuments({ promotionId: promotion._id });
  if (redemptions) throw new ApiError(409, "This promotion has verified redemptions and cannot be deleted. Deactivate or archive it instead.", "PROMOTION_HAS_REDEMPTIONS");
  const unsettledPayments = await SubscriptionPayment.exists({
    promoCode: promotion.code,
    $or: [
      { status: { $in: ["processing", "pending_verification", "verified"] } },
      { status: "pending", expiresAt: { $gt: new Date() } },
    ],
  });
  if (unsettledPayments) throw new ApiError(409, "This promotion is attached to unsettled checkouts. Pause it instead of deleting it.", "PROMOTION_HAS_PENDING_CHECKOUTS");
  await writeAdminAudit(req, { action: "promotion.deleted", resourceType: "promotion", resourceId: promotion._id.toString(), previousValue: { code: promotion.code, name: promotion.name } });
  await promotion.deleteOne();
  res.status(204).end();
};

export const getAdminPromotion: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.promotionId)) throw new ApiError(400, "Invalid promotion ID");
  const promotion = await SubscriptionPromotion.findOne().where("_id").equals(req.params.promotionId).lean();
  if (!promotion) throw new ApiError(404, "Promotion not found");
  const [redemptions, stats] = await Promise.all([
    SubscriptionPromotionRedemption.find({ promotionId: promotion._id }).sort({ redeemedAt: -1 }).limit(100).lean(),
    SubscriptionPromotionRedemption.aggregate([
      { $match: { promotionId: promotion._id } },
      { $group: { _id: null, count: { $sum: 1 }, discount: { $sum: "$amountSaved" }, revenue: { $sum: "$discountedAmount" } } },
    ]),
  ]);
  const businesses = await Business.find().where("_id").in(redemptions.map((item) => item.businessId)).select("name email").lean();
  const businessMap = new Map(businesses.map((business) => [business._id.toString(), business]));
  res.json({
    promotion: { ...promotion, effectiveStatus: promotionStatus(promotion, stats[0]?.count ?? 0) },
    stats: { redemptions: stats[0]?.count ?? 0, discountGranted: stats[0]?.discount ?? 0, verifiedRevenue: stats[0]?.revenue ?? 0 },
    redemptions: redemptions.map((item) => ({ ...item, business: businessMap.get(item.businessId.toString()) ?? null, paymentStatus: "success" })),
  });
};

export const listAdminAuditLogs: RequestHandler = async (req, res) => {
  const { page, limit } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  for (const key of ["adminId", "resourceType", "action", "businessId"] as const) {
    const value = req.query[key];
    if (typeof value === "string" && value.trim()) filter[key] = value.trim().slice(0, 120);
  }
  const [logs, total] = await Promise.all([
    PlatformAdminAudit.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    PlatformAdminAudit.countDocuments(filter),
  ]);
  res.json({ logs, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
};

export const getAdminSystemStatus: RequestHandler = async (_req, res) => {
  res.json({
    api: "available",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    payments: env.PAYSTACK_SECRET_KEY ? "configured" : "not_configured",
    email: env.RESEND_API_KEY || env.EMAIL_SERVER_URL ? "configured" : "not_configured",
    serverTime: new Date(),
  });
};

export const listAdminPermissionCatalog: RequestHandler = (_req, res) => {
  res.json({ permissions: ADMIN_PERMISSIONS });
};

export const listPlatformAdministrators: RequestHandler = async (req, res) => {
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const filter: Record<string, unknown> = {};
  if (q) filter.$or = [{ name: escapedRegex(q) }, { email: escapedRegex(q) }];
  const [administrators, total] = await Promise.all([
    PlatformAdministrator.find().where(filter).select("name email role permissions status lastLoginAt createdAt")
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    PlatformAdministrator.countDocuments(filter),
  ]);
  res.json({ administrators, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
};

export const createPlatformAdministrator: RequestHandler = async (req, res) => {
  const parsed = administratorCreateSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid administrator details", "INVALID_ADMINISTRATOR");
  if (Buffer.byteLength(parsed.data.password, "utf8") > 72) throw new ApiError(400, "Administrator passwords must be no more than 72 UTF-8 bytes", "INVALID_ADMINISTRATOR_PASSWORD");
  if (await PlatformAdministrator.exists({ email: parsed.data.email })) {
    throw new ApiError(409, "An administrator with this email already exists", "ADMINISTRATOR_EMAIL_EXISTS");
  }
  const administrator = await PlatformAdministrator.create({
    name: parsed.data.name,
    email: parsed.data.email,
    passwordHash: await bcrypt.hash(parsed.data.password, 12),
    role: parsed.data.role,
    permissions: [],
    status: "active",
  });
  await writeAdminAudit(req, {
    action: "administrator.created",
    resourceType: "administrator",
    resourceId: administrator._id.toString(),
    newValue: { email: administrator.email, role: administrator.role },
  });
  res.status(201).json({
    administrator: {
      id: administrator._id.toString(),
      name: administrator.name,
      email: administrator.email,
      role: administrator.role,
      status: administrator.status,
    },
  });
};

export const updatePlatformAdministratorStatus: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.adminId)) throw new ApiError(400, "Invalid administrator ID");
  const parsed = z.object({ status: z.enum(["active", "suspended"]), reason: z.string().trim().min(3).max(1000) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Status and reason are required");
  if (req.params.adminId === req.platformAdmin?._id.toString()) throw new ApiError(409, "You cannot suspend your own administrator account");
  const administrator = await PlatformAdministrator.findOne().where("_id").equals(req.params.adminId);
  if (!administrator) throw new ApiError(404, "Administrator not found");
  if (administrator.role === "SUPER_ADMIN") throw new ApiError(403, "A Super Admin account cannot be changed here", "SUPER_ADMIN_PROTECTED");
  const previousStatus = administrator.status;
  administrator.status = parsed.data.status;
  administrator.suspendedAt = parsed.data.status === "suspended" ? new Date() : undefined;
  await administrator.save();
  if (parsed.data.status === "suspended") {
    await PlatformAdminSession.updateMany(
      { adminId: administrator._id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
  }
  await writeAdminAudit(req, {
    action: `administrator.${parsed.data.status}`,
    resourceType: "administrator",
    resourceId: administrator._id.toString(),
    previousValue: { status: previousStatus },
    newValue: { status: administrator.status },
    reason: parsed.data.reason,
  });
  res.json({ administrator: { id: administrator._id.toString(), email: administrator.email, role: administrator.role, status: administrator.status } });
};
