import mongoose, { Schema, Types } from "mongoose";

export interface SubscriptionPromotionRedemptionRecord {
  promotionId: Types.ObjectId;
  businessId: Types.ObjectId;
  paymentId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  code: string;
  plan: "basic" | "business";
  originalAmount: number;
  discountedAmount: number;
  amountSaved: number;
  reference: string;
  redeemedAt: Date;
}

const SubscriptionPromotionRedemptionSchema = new Schema<SubscriptionPromotionRedemptionRecord>({
  promotionId: { type: Schema.Types.ObjectId, ref: "SubscriptionPromotion", required: true },
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: "SubscriptionPayment", required: true, unique: true },
  subscriptionId: { type: Schema.Types.ObjectId, ref: "BusinessPlanSubscription", required: true },
  code: { type: String, required: true, uppercase: true },
  plan: { type: String, enum: ["basic", "business"], required: true },
  originalAmount: { type: Number, required: true, min: 1 },
  discountedAmount: { type: Number, required: true, min: 1 },
  amountSaved: { type: Number, required: true, min: 0 },
  reference: { type: String, required: true },
  redeemedAt: { type: Date, required: true },
}, { timestamps: false, collection: "subscriptionpromotionredemptions" });

SubscriptionPromotionRedemptionSchema.index({ businessId: 1, promotionId: 1 }, { unique: true });
export const SubscriptionPromotionRedemption =
  (mongoose.models.SubscriptionPromotionRedemption as mongoose.Model<SubscriptionPromotionRedemptionRecord> | undefined)
  ?? mongoose.model<SubscriptionPromotionRedemptionRecord>("SubscriptionPromotionRedemption", SubscriptionPromotionRedemptionSchema);
