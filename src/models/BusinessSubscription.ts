import mongoose, { Schema, Types } from "mongoose";

export interface IBusinessSubscription {
  businessId: Types.ObjectId;
  planId: Types.ObjectId;

  status: "active" | "canceled" | "past_due" | "expired";

  currentPeriodStart: Date;
  currentPeriodEnd: Date;

  monthlyEmailsSent: number;
  monthlyResetDate: Date;

  autoRenew: boolean;
}

const BusinessSubscriptionSchema = new Schema<IBusinessSubscription>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },

    planId: {
      type: Schema.Types.ObjectId,
      ref: "SubscriptionPlan",
      required: true,
    },

    status: {
      type: String,
      enum: ["active", "canceled", "past_due", "expired"],
      default: "active",
    },

    currentPeriodStart: { type: Date, required: true },
    currentPeriodEnd: { type: Date, required: true },

    monthlyEmailsSent: { type: Number, default: 0 },
    monthlyResetDate: { type: Date, required: true },

    autoRenew: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const BusinessSubscription =
  mongoose.models.BusinessSubscription ||
  mongoose.model<IBusinessSubscription>(
    "BusinessSubscription",
    BusinessSubscriptionSchema,
  );
