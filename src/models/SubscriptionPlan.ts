import mongoose, { Schema, Types } from "mongoose";

export interface ISubscriptionPlan {
  name: "FREE" | "PRO" | "ENTERPRISE";
  price: number; // monthly price
  currency: string;

  dailyEmailLimit: number;
  monthlyEmailLimit: number;
  monthlyEmailsSent: number;

  features: {
    emailCampaigns: boolean;
    automation: boolean;
  };
}

const SubscriptionPlanSchema = new Schema<ISubscriptionPlan>(
  {
    name: {
      type: String,
      enum: ["FREE", "PRO", "ENTERPRISE"],
      default: "FREE",
      required: true,
      unique: true,
    },
    price: { type: Number, required: true },
    currency: { type: String, default: "NGN" },

    dailyEmailLimit: { type: Number, default: 5 },
    monthlyEmailLimit: { type: Number, default: 50 },
    monthlyEmailsSent: { type: Number, default: 0 },

    features: {
      emailCampaigns: { type: Boolean, default: false },
      automation: { type: Boolean, default: false },
    },
  },
  { timestamps: true },
);

export const SubscriptionPlan =
  mongoose.models.SubscriptionPlan ||
  mongoose.model<ISubscriptionPlan>("SubscriptionPlan", SubscriptionPlanSchema);
