import mongoose, { Schema, Types, model } from "mongoose";

export interface StoreDiscountRedemptionRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  discountId: Types.ObjectId;
  orderId: Types.ObjectId;
  customerEmailHash: string;
  usageIndex: number;
  createdAt: Date;
}

const StoreDiscountRedemptionSchema = new Schema<StoreDiscountRedemptionRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  discountId: { type: Schema.Types.ObjectId, ref: "StoreDiscount", required: true },
  orderId: { type: Schema.Types.ObjectId, ref: "StoreOrder", required: true },
  customerEmailHash: { type: String, required: true, select: false },
  usageIndex: { type: Number, min: 1, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "storediscountredemptions" });

StoreDiscountRedemptionSchema.index({ discountId: 1, customerEmailHash: 1, usageIndex: 1 }, { unique: true });
StoreDiscountRedemptionSchema.index({ orderId: 1 }, { unique: true });
StoreDiscountRedemptionSchema.index({ businessId: 1, discountId: 1 });

export const StoreDiscountRedemption = (mongoose.models.StoreDiscountRedemption as mongoose.Model<StoreDiscountRedemptionRecord> | undefined)
  ?? model<StoreDiscountRedemptionRecord>("StoreDiscountRedemption", StoreDiscountRedemptionSchema);
