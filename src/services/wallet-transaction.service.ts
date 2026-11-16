import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { sendEmail } from "./email.service.js";
import { ApiError } from "../utils/ApiError.js";

export type WalletTransactionType = "credit" | "debit";

export function calculateCashbackAmount(
  amount: number,
  cashbackType: "flat" | "range",
  cashbackPercent?: number,
  cashbackRanges?: { min: number; max: number; percent: number }[],
): number {
  if (cashbackType === "flat") return (amount * (cashbackPercent ?? 0)) / 100;
  for (const range of cashbackRanges ?? []) {
    if (amount >= range.min && amount <= range.max) return (amount * range.percent) / 100;
  }
  return 0;
}

export async function processWalletTransaction(input: {
  businessId: string;
  customerId: string;
  amount: number;
  type: WalletTransactionType;
  idempotencyKey: string;
  description?: string;
}) {
  const { businessId, customerId, amount, type, idempotencyKey, description } = input;
  const [customer, business] = await Promise.all([
    User.findOne()
      .where("_id").equals(customerId)
      .where("businessId").equals(businessId)
      .where("role").equals(UserRole.CUSTOMER),
    Business.findOne().where("_id").equals(businessId),
  ]);
  if (!customer) throw new ApiError(404, "Customer not found", "CUSTOMER_NOT_FOUND");
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");

  const wallet = await Wallet.findOne()
    .where("customerId").equals(customer._id)
    .where("businessId").equals(business._id);
  if (!wallet) throw new ApiError(404, "Wallet not found", "WALLET_NOT_FOUND");

  const cashbackAmount = type === "credit"
    ? calculateCashbackAmount(
      amount,
      business.cashbackType,
      business.cashbackPercent,
      business.cashbackRanges,
    )
    : 0;
  const transactionObjectId = new mongoose.Types.ObjectId(
    createHash("sha256")
      .update(`${businessId}:${idempotencyKey}`)
      .digest()
      .subarray(0, 12),
  );
  const session = await mongoose.startSession();
  let created = false;
  try {
    await session.withTransaction(async () => {
      await WalletTransaction.create(
        [{
          _id: transactionObjectId,
          customerId: customer._id,
          businessId: business._id,
          type,
          amount,
          cashbackAmount: type === "credit" ? cashbackAmount : undefined,
          ...(description ? { description } : {}),
        }],
        { session },
      );
      const update = await Wallet.updateOne(
        {
          _id: wallet._id,
          businessId: business._id,
          ...(type === "debit" ? { balance: { $gte: amount } } : {}),
        } as never,
        { $inc: { balance: type === "credit" ? cashbackAmount : -amount } } as never,
        { session },
      );
      if (update.matchedCount === 0) {
        if (type === "debit") throw new ApiError(400, "Insufficient balance", "INSUFFICIENT_BALANCE");
        throw new ApiError(404, "Wallet not found", "WALLET_NOT_FOUND");
      }
      created = true;
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    created = false;
  } finally {
    await session.endSession();
  }

  const [updatedWallet, transaction] = await Promise.all([
    Wallet.findOne().where("_id").equals(wallet._id).lean(),
    WalletTransaction.findOne().where("_id").equals(transactionObjectId).lean(),
  ]);
  if (!updatedWallet || !transaction)
    throw new ApiError(500, "Transaction record could not be loaded", "TRANSACTION_UNAVAILABLE");

  const sameRequest =
    transaction.businessId.toString() === business._id.toString() &&
    transaction.customerId.toString() === customer._id.toString() &&
    transaction.type === type &&
    transaction.amount === amount &&
    (transaction.description ?? undefined) === description;
  if (!sameRequest)
    throw new ApiError(409, "Idempotency-Key was already used for a different transaction", "IDEMPOTENCY_CONFLICT");

  if (created && type === "credit" && customer.email) {
    const money = (value: number) => value.toLocaleString("en-NG");
    void sendEmail({
      to: customer.email,
      subject: `You earned cashback at ${business.name}`,
      html: `<h2>Cashback earned</h2><p>Hi ${escapeHtml(customer.name)},</p><p>You earned <strong>₦${money(cashbackAmount)}</strong> from your purchase at <strong>${escapeHtml(business.name)}</strong>.</p><p>Purchase amount: ₦${money(amount)}</p>`,
    }).catch(() => undefined);
  }
  return { wallet: updatedWallet, transaction, cashbackAmount, created };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
}
