import type { RequestHandler } from "express";
import { z } from "zod";
import { UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { processWalletTransaction } from "../services/wallet-transaction.service.js";

const schema = z.object({
  customerId: z.string().min(1),
  amount: z.number().finite().positive(),
  type: z.enum(["credit", "debit"]),
});

export const createWalletTransaction: RequestHandler = async (req, res) => {
  if (
    !req.auth?.businessId ||
    ![UserRole.BUSINESS_ADMIN, UserRole.STAFF].includes(
      req.auth.role as UserRole,
    )
  ) {
    throw new ApiError(403, "You are not authorized to perform this action");
  }
  const parsed = schema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(400, "Missing or invalid transaction fields");
  const { customerId, amount, type } = parsed.data;
  const idempotencyKey = req.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new ApiError(400, "A valid Idempotency-Key header is required");
  }
  const result = await processWalletTransaction({
    businessId: req.auth.businessId,
    customerId,
    amount,
    type,
    idempotencyKey,
    ...(req.header("X-Client-Type")?.toLowerCase() === "mobile" ? { notificationChannel: "mobile" as const } : {}),
  });
  res.json({
    success: true,
    message: type === "credit" && result.cashbackAmount <= 0
      ? "Purchase recorded, but no cashback was added. Set a cashback rate or add a range that covers this purchase amount in Cashback Settings."
      : "Transaction successful",
    transaction: result.transaction,
    wallet: result.wallet,
  });
};
