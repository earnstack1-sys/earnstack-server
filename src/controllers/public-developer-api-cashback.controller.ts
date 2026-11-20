import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { processWalletTransaction } from "../services/wallet-transaction.service.js";
import { ApiError } from "../utils/ApiError.js";

const objectIdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/);
const referenceSchema = z.string().trim().min(1).max(160);
const earnSchema = z.object({
  customerId: objectIdSchema,
  purchaseAmount: z.number().finite().positive(),
  reference: referenceSchema,
});
const redeemSchema = z.object({
  customerId: objectIdSchema,
  amount: z.number().finite().positive(),
  reference: referenceSchema,
});
const transactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function context(req: Request) {
  if (!req.developerApi) throw new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY");
  return req.developerApi;
}

function invalidRequest(error: z.ZodError): never {
  throw new ApiError(400, error.issues[0]?.message ?? "Invalid request parameters", "INVALID_REQUEST");
}

function idempotencyKey(req: Request): string {
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || key.length > 200)
    throw new ApiError(400, "A valid Idempotency-Key header is required", "IDEMPOTENCY_KEY_REQUIRED");
  return `${context(req).integrationId}:${key}`;
}

async function findCustomer(businessId: string, customerId: string) {
  const customer = await User.findOne()
    .where("_id").equals(customerId)
    .where("businessId").equals(businessId)
    .where("role").equals(UserRole.CUSTOMER)
    .select("_id");
  if (!customer) throw new ApiError(404, "Customer not found", "CUSTOMER_NOT_FOUND");
  return customer;
}

export const getPublicCashbackBalance: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const customerId = objectIdSchema.safeParse(req.params.customerId);
  if (!customerId.success) throw new ApiError(404, "Customer not found", "CUSTOMER_NOT_FOUND");
  const customer = await findCustomer(businessId, customerId.data);
  const wallet = await Wallet.findOne()
    .where("customerId").equals(customer._id)
    .where("businessId").equals(businessId)
    .select("balance updatedAt")
    .lean();
  if (!wallet) throw new ApiError(404, "Wallet not found", "WALLET_NOT_FOUND");
  res.json({
    success: true,
    data: { customerId: customer._id, balance: wallet.balance, updatedAt: wallet.updatedAt },
  });
};

export const listPublicCashbackTransactions: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const customerId = objectIdSchema.safeParse(req.params.customerId);
  if (!customerId.success) throw new ApiError(404, "Customer not found", "CUSTOMER_NOT_FOUND");
  const query = transactionsQuerySchema.safeParse(req.query);
  if (!query.success) invalidRequest(query.error);
  const customer = await findCustomer(businessId, customerId.data);
  const transactionsQuery = WalletTransaction.find()
    .where("businessId").equals(businessId)
    .where("customerId").equals(customer._id);
  const countQuery = WalletTransaction.countDocuments()
    .where("businessId").equals(businessId)
    .where("customerId").equals(customer._id);
  const [transactions, total] = await Promise.all([
    transactionsQuery
      .select("type amount cashbackAmount description createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.data.page - 1) * query.data.limit)
      .limit(query.data.limit)
      .lean(),
    countQuery,
  ]);
  res.json({
    success: true,
    data: transactions.map((transaction) => ({
      id: transaction._id,
      type: transaction.type,
      amount: transaction.amount,
      cashbackAmount: transaction.cashbackAmount ?? 0,
      reference: transaction.description,
      createdAt: transaction.createdAt,
    })),
    pagination: {
      page: query.data.page,
      limit: query.data.limit,
      total,
      totalPages: Math.ceil(total / query.data.limit),
    },
  });
};

export const earnPublicCashback: RequestHandler = async (req, res) => {
  const parsed = earnSchema.safeParse(req.body);
  if (!parsed.success) invalidRequest(parsed.error);
  const { businessId } = context(req);
  const result = await processWalletTransaction({
    businessId,
    customerId: parsed.data.customerId,
    amount: parsed.data.purchaseAmount,
    type: "credit",
    idempotencyKey: idempotencyKey(req),
    description: `Cashback purchase: ${parsed.data.reference}`,
  });
  res.status(result.created ? 201 : 200).json({
    success: true,
    data: {
      transactionId: result.transaction._id,
      customerId: result.transaction.customerId,
      purchaseAmount: result.transaction.amount,
      cashbackEarned: result.transaction.cashbackAmount ?? 0,
      ...(result.transaction.cashbackAmount ? {} : { cashbackNotice: "No cashback rate matched this purchase. Configure a flat rate or a range that covers the purchase amount." }),
      balance: result.wallet.balance,
      reference: parsed.data.reference,
      replayed: !result.created,
      createdAt: result.transaction.createdAt,
    },
  });
};

export const redeemPublicCashback: RequestHandler = async (req, res) => {
  const parsed = redeemSchema.safeParse(req.body);
  if (!parsed.success) invalidRequest(parsed.error);
  const { businessId } = context(req);
  const result = await processWalletTransaction({
    businessId,
    customerId: parsed.data.customerId,
    amount: parsed.data.amount,
    type: "debit",
    idempotencyKey: idempotencyKey(req),
    description: `Cashback redemption: ${parsed.data.reference}`,
  });
  res.status(result.created ? 201 : 200).json({
    success: true,
    data: {
      transactionId: result.transaction._id,
      customerId: result.transaction.customerId,
      cashbackRedeemed: result.transaction.amount,
      balance: result.wallet.balance,
      reference: parsed.data.reference,
      replayed: !result.created,
      createdAt: result.transaction.createdAt,
    },
  });
};
