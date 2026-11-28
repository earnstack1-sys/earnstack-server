import mongoose, { Schema, Types } from "mongoose";
import type { BillingPeriod, SubscriptionPlanKey } from "../config/subscription-plans.js";

export type BusinessPlanSubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "pending_payment"
  | "expired"
  | "cancelled"
  | "suspended";

export interface BusinessPlanSubscriptionRecord {
  businessId: Types.ObjectId;
  plan: SubscriptionPlanKey;
  status: BusinessPlanSubscriptionStatus;
  billingPeriod?: BillingPeriod;
  trialStartedAt?: Date;
  trialEndsAt?: Date;
  currentPeriodStartedAt?: Date;
  currentPeriodEndsAt?: Date;
  selectedModules: string[];
  cancelAtPeriodEnd: boolean;
  lastPaymentId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const BusinessPlanSubscriptionSchema = new Schema<BusinessPlanSubscriptionRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true },
  plan: { type: String, enum: ["free", "basic", "business"], required: true },
  status: { type: String, enum: ["trialing", "active", "past_due", "pending_payment", "expired", "cancelled", "suspended"], required: true },
  billingPeriod: { type: String, enum: ["monthly", "quarterly", "semiannual", "yearly"] },
  trialStartedAt: Date,
  trialEndsAt: Date,
  currentPeriodStartedAt: Date,
  currentPeriodEndsAt: Date,
  selectedModules: { type: [String], default: [] },
  cancelAtPeriodEnd: { type: Boolean, default: false },
  lastPaymentId: { type: Schema.Types.ObjectId, ref: "SubscriptionPayment" },
}, { timestamps: true, collection: "businessplansubscriptions" });

export const BusinessPlanSubscription =
  (mongoose.models.BusinessPlanSubscription as mongoose.Model<BusinessPlanSubscriptionRecord> | undefined)
  ?? mongoose.model<BusinessPlanSubscriptionRecord>("BusinessPlanSubscription", BusinessPlanSubscriptionSchema);
