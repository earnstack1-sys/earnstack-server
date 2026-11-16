import mongoose, { Schema, Types, model } from "mongoose";

export type CentralPaymentStatus = "initiated" | "pending" | "processing" | "successful" | "failed" | "cancelled" | "expired" | "reversed" | "partially_refunded" | "refunded";
export type PaymentSettlementStatus = "unsettled" | "partially_settled" | "settled" | "reconciliation_required";

export interface PaymentTransactionRecord {
  _id: Types.ObjectId; businessId: Types.ObjectId; customerId?: Types.ObjectId; customerSnapshot?: Record<string, unknown>;
  reference: string; amount: number; currency: string; method: string; gateway: "manual" | "paystack" | "flutterwave" | "other";
  gatewayReference?: string; sourceType: string; sourceId?: Types.ObjectId; status: CentralPaymentStatus;
  verificationStatus: "unverified" | "pending" | "verified" | "failed"; settlementStatus: PaymentSettlementStatus;
  transactionFee: number; netAmount: number; paidAt?: Date; createdBy: Types.ObjectId; idempotencyHash: string; requestHash?: string; metadata?: Record<string, unknown>;
  createdAt: Date; updatedAt: Date;
}

const PaymentTransactionSchema = new Schema<PaymentTransactionRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User" }, customerSnapshot: { type: Schema.Types.Mixed },
  reference: { type: String, required: true, trim: true }, amount: { type: Number, required: true, min: 0.01 },
  currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3 },
  method: { type: String, required: true, enum: ["bank_transfer", "cash", "card", "mobile_money", "online", "pos_terminal", "manual", "other"] },
  gateway: { type: String, required: true, enum: ["manual", "paystack", "flutterwave", "other"], default: "manual" }, gatewayReference: { type: String, trim: true },
  sourceType: { type: String, required: true, trim: true, maxlength: 40 }, sourceId: { type: Schema.Types.ObjectId },
  status: { type: String, required: true, enum: ["initiated", "pending", "processing", "successful", "failed", "cancelled", "expired", "reversed", "partially_refunded", "refunded"], index: true },
  verificationStatus: { type: String, required: true, enum: ["unverified", "pending", "verified", "failed"], default: "unverified" },
  settlementStatus: { type: String, required: true, enum: ["unsettled", "partially_settled", "settled", "reconciliation_required"], default: "unsettled", index: true },
  transactionFee: { type: Number, min: 0, default: 0 }, netAmount: { type: Number, min: 0, required: true }, paidAt: Date,
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true }, idempotencyHash: { type: String, required: true, unique: true, select: false }, requestHash: { type: String, select: false }, metadata: { type: Schema.Types.Mixed },
}, { timestamps: true, collection: "paymenttransactions" });
PaymentTransactionSchema.index({ businessId: 1, reference: 1 }, { unique: true });
PaymentTransactionSchema.index({ businessId: 1, createdAt: -1 });
PaymentTransactionSchema.index({ businessId: 1, sourceType: 1, sourceId: 1 });
PaymentTransactionSchema.index({ gateway: 1, gatewayReference: 1 }, { unique: true, partialFilterExpression: { gatewayReference: { $type: "string" } } });

export const PaymentTransaction = (mongoose.models.PaymentTransaction as mongoose.Model<PaymentTransactionRecord> | undefined) ?? model<PaymentTransactionRecord>("PaymentTransaction", PaymentTransactionSchema);
