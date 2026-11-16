import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { Business } from "../models/Business.js";
import { PlatformEarning } from "../models/PlatformEarning.js";
import { User, UserRole } from "../models/User.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { ApiError } from "../utils/ApiError.js";
import { timingSafeEqual } from "node:crypto";

function requireCron(req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1]): boolean {
  if (!env.CRON_SECRET) { res.status(503).json({ error: "Scheduled job authentication is not configured" }); return false; }
  const supplied = req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  const expected = Buffer.from(env.CRON_SECRET);
  const actual = Buffer.from(supplied);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) { res.status(401).json({ error: "Unauthorized" }); return false; }
  return true;
}

export const calculateWeeklyEarnings: RequestHandler = async (req, res) => {
  if (!requireCron(req, res)) return;
  const now = new Date();
  const weekEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  weekEnd.setUTCDate(weekEnd.getUTCDate() - ((weekEnd.getUTCDay() + 6) % 7));
  const weekStart = new Date(weekEnd); weekStart.setUTCDate(weekStart.getUTCDate() - 7);
  const businesses = await Business.find().where("isActive").equals(true);
  let created = 0;
  for (const business of businesses) {
    const exists = await PlatformEarning.findOne().where("businessId").equals(business._id).where("weekStart").equals(weekStart);
    if (exists) continue;
    const transactions = await WalletTransaction.find().where("businessId").equals(business._id).where("type").equals("credit").where("createdAt").gte(weekStart.getTime()).lte(weekEnd.getTime());
    const totalCashback = transactions.reduce((sum, transaction) => sum + (transaction.cashbackAmount ?? 0), 0);
    const amount = totalCashback * 0.02;
    if (amount <= 0) continue;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const duplicate = await PlatformEarning.findOne().where("businessId").equals(business._id).where("weekStart").equals(weekStart).session(session);
        if (duplicate) return;
        await PlatformEarning.create([{ businessId: business._id, cashbackTotal: totalCashback, platformPercent: 2, amount, weekStart, weekEnd }], { session });
        await Business.updateOne({ _id: business._id } as never, { $inc: { platformDebt: amount } } as never, { session });
        created += 1;
      });
    } finally { await session.endSession(); }
  }
  res.json({ success: true, created, weekStart: weekStart.toISOString(), weekEnd: weekEnd.toISOString() });
};

export const enforcePlatformBlocks: RequestHandler = async (req, res) => {
  if (!requireCron(req, res)) return;
  const result = await Business.updateMany({ platformDebt: { $gte: 10_000 } } as never, { $set: { platformBlocked: true } } as never);
  res.json({ success: true, blocked: result.modifiedCount });
};

export const verifyPlatformPayment: RequestHandler = async (req, res) => {
  if (req.auth?.role !== UserRole.BUSINESS_ADMIN || !req.auth.userId) throw new ApiError(403, "Business owner access is required");
  if (!env.PAYSTACK_SECRET_KEY) throw new ApiError(503, "Payment verification is not configured");
  const reference = typeof req.body?.reference === "string" ? req.body.reference.trim() : "";
  if (!reference || reference.length > 200) throw new ApiError(400, "Payment reference is required");
  const business = await Business.findOne().where("ownerId").equals(req.auth.userId);
  if (!business) throw new ApiError(404, "Business not found");
  if ((business.platformDebt ?? 0) <= 0) throw new ApiError(400, "No outstanding platform debt");
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } });
  if (!response.ok) throw new ApiError(502, "Payment provider verification failed");
  const result = await response.json() as { status?: boolean; data?: { status?: string; reference?: string; amount?: number; currency?: string } };
  if (!result.status || result.data?.status !== "success" || result.data.reference !== reference || result.data.currency !== "NGN" || typeof result.data.amount !== "number") throw new ApiError(400, "Payment could not be verified");
  if (result.data.amount < Math.ceil(business.platformDebt * 100)) throw new ApiError(400, "Verified payment does not cover the outstanding platform debt");
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      business.platformDebt = 0;
      business.platformBlocked = false;
      await business.save({ session });
      await PlatformEarning.updateMany({ businessId: business._id, isPaid: false } as never, { $set: { isPaid: true, paidAt: new Date(), paymentReference: reference } } as never, { session });
    });
  } finally { await session.endSession(); }
  res.json({ success: true, message: "Payment verified and account restored" });
};
