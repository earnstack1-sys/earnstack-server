import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { businessEmailFrom, escapeEmailHtml, renderEmail, sendEmail } from "./email.service.js";
import { ApiError } from "../utils/ApiError.js";
import { logger } from "../config/logger.js";
import { sendEarnStackCashbackWhatsAppMessage } from "./marketing-integration.service.js";
import { sendEarnStackSms } from "./customer-messaging.service.js";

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
  notificationChannel?: "mobile";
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

  const money = (value: number) => new Intl.NumberFormat("en-NG", { style: "currency", currency: business.currency || "NGN", maximumFractionDigits: 2 }).format(value);

  if (created && type === "credit" && cashbackAmount > 0 && customer.email && customer.communicationPreferences?.cashback.email === true) {
    const detailRow = (label: string, value: number, emphasize = false) =>
      `<tr><td style="padding:12px 0;color:${emphasize ? "#191d26" : "#596273"};font-size:14px;font-weight:${emphasize ? "700" : "400"}">${label}</td><td align="right" style="padding:12px 0;color:${emphasize ? "#c65328" : "#191d26"};font-size:${emphasize ? "18px" : "14px"};font-weight:700">${money(value)}</td></tr>`;
    void sendEmail({
      to: customer.email,
      from: businessEmailFrom(business.name),
      subject: `You earned cashback at ${business.name}`,
      html: renderEmail({
        title: "Cashback earned",
        recipientName: customer.name,
        businessName: business.name,
        contentHtml: `<p style="margin:0 0 20px">Your purchase earned you cashback. It has been added to your EarnStack wallet.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#fff7ed;padding:0 16px"><tbody>${detailRow("Cashback added", cashbackAmount, true)}${detailRow("Purchase amount", amount)}${detailRow("Wallet balance", updatedWallet.balance)}</tbody></table><p style="margin:18px 0 0;color:#596273;font-size:13px">Thank you for shopping with ${escapeEmailHtml(business.name)}.</p>`,
      }),
    }).catch(() => undefined);
  }
  if (created && (customer.communicationPreferences?.cashback.whatsapp === true || customer.whatsappOptIn === true)
      && ((type === "credit" && cashbackAmount > 0) || type === "debit")) {
    void sendEarnStackCashbackWhatsAppMessage({
      customer: { name: customer.name, phone: customer.phone, whatsappOptIn: customer.whatsappOptIn },
      businessName: business.name,
      transactionType: type,
      cashbackAmount,
      purchaseAmount: amount,
      walletBalance: updatedWallet.balance,
      currency: business.currency,
    }).catch((error) => logger.warn({ err: error, businessId, customerId, transactionId: transaction._id.toString() }, "EarnStack cashback WhatsApp notification failed"));
  }
  if (created && (customer.communicationPreferences?.cashback.sms === true || customer.smsOptIn === true) && customer.phone
      && ((type === "credit" && cashbackAmount > 0) || type === "debit")) {
    const smsMessage = type === "credit"
      ? `EarnStack: You earned ${money(cashbackAmount)} cashback at ${business.name}. Purchase ${money(amount)}. Balance ${money(updatedWallet.balance)}.`
      : `EarnStack: ${money(amount)} cashback was redeemed at ${business.name}. Balance ${money(updatedWallet.balance)}.`;
    void sendEarnStackSms({ to: customer.phone, message: smsMessage }).catch((error) => logger.warn({ err: error, businessId, customerId, transactionId: transaction._id.toString() }, "EarnStack cashback SMS notification failed"));
  }
  return { wallet: updatedWallet, transaction, cashbackAmount, created };
}

