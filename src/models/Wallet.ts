import mongoose, { Schema, Types } from "mongoose";

export interface IWallet {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  businessId: Types.ObjectId;
  balance: number;
  createdAt: Date;
  updatedAt: Date;
}

const WalletSchema = new Schema<IWallet>(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },

    balance: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

WalletSchema.index({ customerId: 1, businessId: 1 }, { unique: true });

export const Wallet =
  mongoose.models.Wallet || mongoose.model<IWallet>("Wallet", WalletSchema);
