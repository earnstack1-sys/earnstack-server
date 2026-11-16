import mongoose, { Schema, Types } from "mongoose";

export interface IWalletTransaction {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  businessId: Types.ObjectId;
  type: "credit" | "debit";
  amount: number; // actual amount credited/debited
  cashbackAmount?: number; // amount credited as cashback
  description: string;
  createdAt: Date;
}

const WalletTransactionSchema = new Schema<IWalletTransaction>(
  {
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    type: { type: String, enum: ["credit", "debit"], required: true },
    amount: { type: Number, required: true },
    cashbackAmount: { type: Number },
    description: { type: String },
  },
  { timestamps: true },
);

WalletTransactionSchema.index({ businessId: 1, customerId: 1, createdAt: -1 });

export const WalletTransaction =
  mongoose.models.WalletTransaction ||
  mongoose.model<IWalletTransaction>(
    "WalletTransaction",
    WalletTransactionSchema,
  );
