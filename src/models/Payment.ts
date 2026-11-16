import mongoose, { Schema, Document } from "mongoose";

export type PaymentStatus = "pending" | "success" | "failed";

export interface IPayment extends Document {
  businessId: mongoose.Types.ObjectId;
  planId: mongoose.Types.ObjectId;
  amount: number;
  currency: string;
  reference: string;
  status: PaymentStatus;
  paidAt?: Date;
  metadata?: any;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },

    planId: {
      type: Schema.Types.ObjectId,
      ref: "Plan",
      required: true,
    },

    amount: {
      type: Number,
      required: true,
    },

    currency: {
      type: String,
      default: "NGN",
    },

    reference: {
      type: String,
      required: true,
      unique: true, // VERY IMPORTANT
    },

    status: {
      type: String,
      enum: ["pending", "success", "failed"],
      default: "pending",
      index: true,
    },

    paidAt: {
      type: Date,
    },

    //     paymentType: {
    //   type: String,
    //   enum: ["subscription", "addon", "one_time"],
    //   default: "subscription",
    // },

    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  },
);

export const Payment = mongoose.model<IPayment>("Payment", PaymentSchema);
