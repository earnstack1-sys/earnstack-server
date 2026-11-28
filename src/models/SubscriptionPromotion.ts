import mongoose, { Schema, Types } from "mongoose";
import type { BillingPeriod, PaidPlan } from "../config/subscription-plans.js";

export interface SubscriptionPromotionRecord {
  code: string;
  name: string;
  description: string;
  status: "draft" | "active" | "paused" | "inactive";
  eligiblePlans: PaidPlan[];
  eligibleBillingPeriods: BillingPeriod[];
  fixedPrices: Partial<Record<PaidPlan, number>>;
  discountRules: Array<{
    plan: PaidPlan;
    billingPeriod: BillingPeriod;
    type: "fixed_price" | "percentage" | "fixed_amount";
    value: number;
  }>;
  headline?: string;
  supportingText?: string;
  ctaLabel?: string;
  terms?: string;
  internalNotes?: string;
  showToEligibleUsers: boolean;
  showModal: boolean;
  showBanner: boolean;
  maxRedemptionsPerUser?: number;
  minimumPurchaseAmount?: number;
  newBusinessOnly: boolean;
  existingSubscriberOnly: boolean;
  startsAt?: Date;
  endsAt?: Date;
  maxRedemptions?: number;
  maxRedemptionsPerBusiness: number;
  createdAt: Date;
  updatedAt: Date;
}

const SubscriptionPromotionSchema = new Schema<SubscriptionPromotionRecord>({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true },
  description: { type: String, required: true },
  status: { type: String, enum: ["draft", "active", "paused", "inactive"], required: true, default: "draft" },
  eligiblePlans: [{ type: String, enum: ["basic", "business"] }],
  eligibleBillingPeriods: [{ type: String, enum: ["monthly", "quarterly", "semiannual", "yearly"] }],
  fixedPrices: { basic: Number, business: Number },
  discountRules: [{
    plan: { type: String, enum: ["basic", "business"], required: true },
    billingPeriod: { type: String, enum: ["monthly", "quarterly", "semiannual", "yearly"], required: true },
    type: { type: String, enum: ["fixed_price", "percentage", "fixed_amount"], required: true },
    value: { type: Number, required: true, min: 0 },
  }],
  headline: { type: String, maxlength: 180 },
  supportingText: { type: String, maxlength: 500 },
  ctaLabel: { type: String, maxlength: 80 },
  terms: { type: String, maxlength: 5000 },
  internalNotes: { type: String, maxlength: 2000 },
  showToEligibleUsers: { type: Boolean, default: true },
  showModal: { type: Boolean, default: false },
  showBanner: { type: Boolean, default: true },
  maxRedemptionsPerUser: { type: Number, min: 1 },
  minimumPurchaseAmount: { type: Number, min: 0 },
  newBusinessOnly: { type: Boolean, default: false },
  existingSubscriberOnly: { type: Boolean, default: false },
  startsAt: Date,
  endsAt: Date,
  maxRedemptions: Number,
  maxRedemptionsPerBusiness: { type: Number, required: true, min: 1, default: 1 },
}, { timestamps: true, collection: "subscriptionpromotions" });

export const SubscriptionPromotion =
  (mongoose.models.SubscriptionPromotion as mongoose.Model<SubscriptionPromotionRecord> | undefined)
  ?? mongoose.model<SubscriptionPromotionRecord>("SubscriptionPromotion", SubscriptionPromotionSchema);
