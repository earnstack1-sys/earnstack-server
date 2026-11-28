import mongoose, { Schema, Types } from "mongoose";
import type { BillingPeriod, PaidPlan } from "../config/subscription-plans.js";

export type SubscriptionPaymentStatus = "pending" | "processing" | "pending_verification" | "verified" | "success" | "failed" | "expired";

export interface SubscriptionPaymentRecord {
  businessId: Types.ObjectId;
  userId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  plan: PaidPlan;
  billingPeriod: BillingPeriod;
  selectedModules: string[];
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: "NGN";
  promoCode?: string;
  reference: string;
  authorizationUrl?: string;
  providerTransactionId?: string;
  status: SubscriptionPaymentStatus;
  expiresAt: Date;
  verifiedAt?: Date;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SubscriptionPaymentSchema = new Schema<SubscriptionPaymentRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  subscriptionId: { type: Schema.Types.ObjectId, ref: "BusinessPlanSubscription", required: true },
  plan: { type: String, enum: ["basic", "business"], required: true },
  billingPeriod: { type: String, enum: ["monthly", "quarterly", "semiannual", "yearly"], required: true },
  selectedModules: { type: [String], default: [] },
  originalAmount: { type: Number, required: true, min: 1 },
  discountAmount: { type: Number, required: true, min: 0 },
  finalAmount: { type: Number, required: true, min: 1 },
  currency: { type: String, enum: ["NGN"], required: true, default: "NGN" },
  promoCode: { type: String, uppercase: true, trim: true },
  reference: { type: String, required: true, unique: true },
  authorizationUrl: String,
  providerTransactionId: String,
  status: { type: String, enum: ["pending", "processing", "pending_verification", "verified", "success", "failed", "expired"], required: true, default: "pending", index: true },
  expiresAt: { type: Date, required: true, index: true },
  verifiedAt: Date,
  paidAt: Date,
}, { timestamps: true, collection: "subscriptionpayments" });

SubscriptionPaymentSchema.index({ businessId: 1, createdAt: -1 });
export const SubscriptionPayment =
  (mongoose.models.SubscriptionPayment as mongoose.Model<SubscriptionPaymentRecord> | undefined)
  ?? mongoose.model<SubscriptionPaymentRecord>("SubscriptionPayment", SubscriptionPaymentSchema);
