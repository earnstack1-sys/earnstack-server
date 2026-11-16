import type { RequestHandler } from "express";
import { Business } from "../models/Business.js";
import { BusinessSubscription } from "../models/BusinessSubscription.js";
import { SubscriptionPlan } from "../models/SubscriptionPlan.js";
import { User, UserRole } from "../models/User.js";

async function getOwnedBusinessId(userId: string | undefined): Promise<string | null> {
  if (!userId) return null;
  const user = await User.findOne().where("_id").equals(userId).select("role businessId");
  if (!user || user.role !== UserRole.BUSINESS_ADMIN) return null;
  if (user.businessId) return user.businessId.toString();
  const business = await Business.findOne().where("ownerId").equals(user._id).select("_id");
  return business?._id.toString() ?? null;
}

export const getMySubscription: RequestHandler = async (req, res) => {
  const businessId = await getOwnedBusinessId(req.auth?.userId);
  if (!businessId) {
    res.status(403).json({ error: "A business owner account is required" });
    return;
  }
  const subscription = await BusinessSubscription.findOne()
    .where("businessId").equals(businessId)
    .populate("planId");
  if (!subscription) {
    res.status(404).json({ error: "No subscription found" });
    return;
  }
  res.json({ subscription });
};

export const createFreeSubscription: RequestHandler = async (req, res) => {
  const businessId = await getOwnedBusinessId(req.auth?.userId);
  if (!businessId) {
    res.status(403).json({ error: "A business owner account is required" });
    return;
  }
  let plan = await SubscriptionPlan.findOne().where("name").equals("FREE");
  if (!plan) {
    plan = await SubscriptionPlan.create({
      name: "FREE",
      price: 0,
      currency: "NGN",
      dailyEmailLimit: 5,
      monthlyEmailLimit: 50,
      monthlyEmailsSent: 0,
      features: { emailCampaigns: true, automation: false },
    });
  }
  const existing = await BusinessSubscription.findOne().where("businessId").equals(businessId);
  if (existing) {
    res.json({ subscription: existing });
    return;
  }
  const now = new Date();
  const end = new Date(now);
  end.setMonth(end.getMonth() + 1);
  const subscription = await BusinessSubscription.create({
    businessId,
    planId: plan._id,
    status: "active",
    currentPeriodStart: now,
    currentPeriodEnd: end,
    monthlyEmailsSent: 0,
    monthlyResetDate: end,
    autoRenew: true,
  });
  res.status(201).json({ subscription });
};
