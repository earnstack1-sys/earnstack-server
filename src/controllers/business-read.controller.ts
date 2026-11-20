import type { RequestHandler } from "express";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { Business } from "../models/Business.js";
import { z } from "zod";
import { getBusinessEntitlements, getCustomerLimit } from "../services/subscription.service.js";
import { env } from "../config/env.js";

const allowed = (req: Parameters<RequestHandler>[0]) =>
  req.auth?.role === UserRole.BUSINESS_ADMIN || req.auth?.role === UserRole.STAFF;

export const listCustomers: RequestHandler = async (req, res) => {
  if (!allowed(req) || !req.auth?.businessId) {
    res.status(403).json({ error: "Business access is required" }); return;
  }
  const [customers, currentCustomers, entitlements] = await Promise.all([
    User.find().where("businessId").equals(req.auth.businessId).where("role").equals(UserRole.CUSTOMER).where("archivedAt").exists(false)
    .select("-password -emailVerificationCode -emailVerificationCodeExpires -resetPasswordToken -resetPasswordExpires -securityPin -securityPinExpires -__v")
    .sort({ createdAt: -1 }).lean(),
    User.countDocuments({ businessId: req.auth.businessId, role: UserRole.CUSTOMER }),
    getBusinessEntitlements(req.auth.businessId),
  ]);
  const customerLimit = getCustomerLimit(entitlements.subscription.plan);
  res.json({ customers, customerAllowance: { plan: entitlements.subscription.plan, currentCustomers, customerLimit, remainingCustomers: customerLimit === null ? null : Math.max(0, customerLimit - currentCustomers), unlimited: customerLimit === null } });
};

export const listWallets: RequestHandler = async (req, res) => {
  if (!allowed(req) || !req.auth?.businessId) {
    res.status(403).json({ error: "Business access is required" }); return;
  }
  const wallets = await Wallet.find().where("businessId").equals(req.auth.businessId).populate("customerId", "name email phone").lean();
  res.json({ wallets, totalBalance: wallets.reduce((sum, wallet) => sum + wallet.balance, 0) });
};

export const listTransactions: RequestHandler = async (req, res) => {
  if (!allowed(req) || !req.auth?.businessId) {
    res.status(403).json({ error: "Business access is required" }); return;
  }
  const transactions = await WalletTransaction.find().where("businessId").equals(req.auth.businessId).where("customerId").ne(null)
    .populate("customerId", "name email phone").sort({ createdAt: -1 }).lean();
  res.json({ transactions });
};

const cashbackSchema = z.object({
  cashbackType: z.enum(["flat", "range"]),
  cashbackPercent: z.number().finite().min(0).max(100).optional(),
  cashbackRanges: z.array(z.object({ min: z.number().finite().min(0), max: z.number().finite().min(0), percent: z.number().finite().min(0).max(100) })).optional(),
}).superRefine((value, ctx) => {
  if (value.cashbackType === "flat" && value.cashbackPercent === undefined) ctx.addIssue({ code: "custom", message: "Cashback percent is required" });
  if (value.cashbackType === "range" && (!value.cashbackRanges?.length || value.cashbackRanges.some((r) => r.min > r.max))) ctx.addIssue({ code: "custom", message: "Valid cashback ranges are required" });
});

export const getCashbackSettings: RequestHandler = async (req, res) => {
  if (req.auth?.role !== UserRole.BUSINESS_ADMIN || !req.auth.businessId) { res.status(403).json({ error: "Business owner access is required" }); return; }
  const business = await Business.findOne().where("_id").equals(req.auth.businessId).select("cashbackType cashbackPercent cashbackRanges");
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  res.json({
    cashbackSettings: { cashbackType: business.cashbackType, cashbackPercent: business.cashbackPercent, cashbackRanges: business.cashbackRanges },
    whatsappNotifications: {
      configured: Boolean(env.EARNSTACK_WHATSAPP_ACCESS_TOKEN && env.EARNSTACK_WHATSAPP_PHONE_NUMBER_ID),
      sender: "EarnStack",
    },
  });
};

export const updateCashbackSettings: RequestHandler = async (req, res) => {
  if (req.auth?.role !== UserRole.BUSINESS_ADMIN || !req.auth.businessId) { res.status(403).json({ error: "Business owner access is required" }); return; }
  const parsed = cashbackSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid cashback settings", details: parsed.error.flatten() }); return; }
  const business = await Business.findOne().where("_id").equals(req.auth.businessId);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  business.cashbackType = parsed.data.cashbackType;
  business.cashbackPercent = parsed.data.cashbackType === "flat" ? parsed.data.cashbackPercent : undefined;
  business.cashbackRanges = parsed.data.cashbackType === "range" ? parsed.data.cashbackRanges : undefined;
  await business.save();
  res.json({ message: "Cashback settings updated successfully", cashbackSettings: { cashbackType: business.cashbackType, cashbackPercent: business.cashbackPercent, cashbackRanges: business.cashbackRanges } });
};
