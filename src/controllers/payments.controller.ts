import type { RequestHandler } from "express";
import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { PaymentAuditLog } from "../models/PaymentAuditLog.js";
import { ApiError } from "../utils/ApiError.js";

function context(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.businessId || !req.auth.userId || req.auth.role !== "BUSINESS_ADMIN") throw new ApiError(403, "Business administrator access is required", "BUSINESS_REQUIRED");
  return { businessId: req.auth.businessId, actorId: req.auth.userId, isAdmin: true };
}
function hash(businessId: string, key: string) { return createHash("sha256").update(`${businessId}:${key}`).digest("hex"); }

export const listPaymentTransactions: RequestHandler = async (req, res) => {
  const { businessId } = context(req); const page = Math.max(1, Number(req.query.page) || 1); const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const filter: Record<string, unknown> = { businessId };
  if (typeof req.query.status === "string" && ["initiated","pending","processing","successful","failed","cancelled","expired","reversed","partially_refunded","refunded"].includes(req.query.status)) filter.status = req.query.status;
  if (typeof req.query.gateway === "string" && ["manual","paystack","flutterwave","other"].includes(req.query.gateway)) filter.gateway = req.query.gateway;
  if (typeof req.query.from === "string" || typeof req.query.to === "string") { const createdAt: Record<string, Date> = {}; if (typeof req.query.from === "string" && !Number.isNaN(Date.parse(req.query.from))) createdAt.$gte = new Date(req.query.from); if (typeof req.query.to === "string" && !Number.isNaN(Date.parse(req.query.to))) createdAt.$lte = new Date(req.query.to); if (Object.keys(createdAt).length) filter.createdAt = createdAt; }
  if (typeof req.query.q === "string" && req.query.q.trim()) { const q = req.query.q.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); filter.$or = [{ reference: { $regex: q, $options: "i" } }, { gatewayReference: { $regex: q, $options: "i" } }]; }
  const [items, total] = await Promise.all([PaymentTransaction.find(filter).select("-idempotencyHash").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), PaymentTransaction.countDocuments(filter)]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const getPaymentOverview: RequestHandler = async (req, res) => {
  const { businessId } = context(req); const start = typeof req.query.from === "string" ? new Date(req.query.from) : new Date(new Date().getFullYear(), new Date().getMonth(), 1); const end = typeof req.query.to === "string" ? new Date(req.query.to) : new Date();
  const match = { businessId: new mongoose.Types.ObjectId(businessId), createdAt: { $gte: start, $lte: end } };
  const [rows, recent] = await Promise.all([PaymentTransaction.aggregate([{ $match: match }, { $group: { _id: { currency: "$currency", status: "$status", settlementStatus: "$settlementStatus" }, count: { $sum: 1 }, amount: { $sum: "$amount" }, fee: { $sum: "$transactionFee" }, net: { $sum: "$netAmount" } } }]), PaymentTransaction.find({ businessId }).select("-idempotencyHash").sort({ createdAt: -1 }).limit(8).lean()]);
  res.json({ from: start, to: end, summary: rows, recent });
};

export const createManualPayment: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = context(req);
  const parsed = z.object({ amount: z.number().finite().positive().max(1_000_000_000), currency: z.string().regex(/^[A-Za-z]{3}$/).transform(v=>v.toUpperCase()), method: z.enum(["bank_transfer","cash","card","mobile_money","pos_terminal","other"]), sourceType: z.string().trim().min(2).max(40).default("direct"), sourceId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(), customerId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(), note: z.string().trim().max(500).optional(), received: z.boolean().default(false) }).safeParse(req.body);
  if (!parsed.success) {
    const errors = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.map(String).join(".") || "payment", issue.path[0] === "amount" ? "The payment amount must be greater than zero and within the supported limit." : issue.path[0] === "method" ? "Choose a valid payment method." : issue.message]));
    throw new ApiError(400, "Please correct the payment details.", "INVALID_PAYMENT_AMOUNT", { errors });
  }
  if (parsed.data.received && !isAdmin) throw new ApiError(403, "Only an administrator can confirm a manual payment", "PAYMENT_ADMIN_REQUIRED");
  const key = req.header("Idempotency-Key")?.trim(); if (!key || key.length < 8 || key.length > 200) throw new ApiError(400, "A valid Idempotency-Key header is required", "IDEMPOTENCY_KEY_REQUIRED");
  const idempotencyHash = hash(businessId,key); const requestHash = createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex"); const existing = await PaymentTransaction.findOne({ idempotencyHash }).select("+idempotencyHash +requestHash"); if (existing) { if (existing.requestHash && existing.requestHash !== requestHash) throw new ApiError(409, "Idempotency key was already used for a different payment", "IDEMPOTENCY_KEY_REUSED"); res.json({ transaction: existing, duplicate: true }); return; }
  const reference = `ES-PAY-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
  const status = parsed.data.received ? "successful" : "pending";
  let transaction;
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    const [created] = await PaymentTransaction.create([{ businessId, reference, amount: Math.round(parsed.data.amount*100)/100, currency: parsed.data.currency, method: parsed.data.method, gateway: "manual", sourceType: parsed.data.sourceType, ...(parsed.data.sourceId ? { sourceId: parsed.data.sourceId } : {}), ...(parsed.data.customerId ? { customerId: parsed.data.customerId } : {}), status, verificationStatus: parsed.data.received ? "verified" : "pending", settlementStatus: "unsettled", transactionFee: 0, netAmount: Math.round(parsed.data.amount*100)/100, paidAt: parsed.data.received ? new Date() : undefined, createdBy: actorId, idempotencyHash, requestHash, ...(parsed.data.note ? { metadata: { note: parsed.data.note } } : {}) }], { session });
    transaction = created!;
    await PaymentAuditLog.create([{ businessId, transactionId: created!._id, actorId, action: "manual_payment_created", details: { status, method: parsed.data.method } }], { session });
  }); }
  catch(error) { if ((error as {code?:number}).code===11000) { const duplicate=await PaymentTransaction.findOne({idempotencyHash}).select("+idempotencyHash +requestHash"); if(duplicate){ if(duplicate.requestHash!==requestHash)throw new ApiError(409,"Idempotency key was already used for a different payment","IDEMPOTENCY_KEY_REUSED"); res.json({transaction:duplicate,duplicate:true});return;} } throw error; }
  finally { await session.endSession(); }
  res.status(201).json({ transaction });
};

export const verifyManualPayment: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = context(req); if (!isAdmin) throw new ApiError(403, "Only an administrator can verify manual payments", "PAYMENT_ADMIN_REQUIRED");
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id; if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Payment not found", "PAYMENT_NOT_FOUND");
  let transaction;
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    transaction = await PaymentTransaction.findOneAndUpdate({ _id: id, businessId, gateway: "manual", status: "pending", verificationStatus: "pending" }, { $set: { status: "successful", verificationStatus: "verified", paidAt: new Date() } }, { new: true, session });
    if (!transaction) throw new ApiError(409, "Payment is no longer awaiting verification", "PAYMENT_NOT_PENDING");
    await PaymentAuditLog.create([{ businessId, transactionId: transaction._id, actorId, action: "manual_payment_verified" }], { session });
  }); } finally { await session.endSession(); }
  res.json({ transaction });
};
