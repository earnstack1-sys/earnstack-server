import mongoose, { Schema, Types } from "mongoose";

export interface IPlatformEarning {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  cashbackTotal: number; // total cashback used to calculate
  platformPercent: number; // e.g 2
  amount: number; // platform earning
  isPaid: boolean;
  paidAt?: Date;
  paymentReference?: string;
  weekStart: Date;
  weekEnd: Date;
  createdAt: Date;
}

const PlatformEarningSchema = new Schema<IPlatformEarning>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },

    cashbackTotal: { type: Number, required: true },

    platformPercent: { type: Number, default: 2 },

    amount: { type: Number, required: true },

    isPaid: { type: Boolean, default: false },

    paidAt: Date,

    paymentReference: String,

    weekStart: Date,
    weekEnd: Date,
  },
  { timestamps: true },
);

export const PlatformEarning =
  mongoose.models.PlatformEarning ||
  mongoose.model<IPlatformEarning>("PlatformEarning", PlatformEarningSchema);
