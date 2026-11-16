import mongoose, { Schema, Types, model } from "mongoose";

export interface StoreDiscountRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  code: string;
  kind: "percent" | "fixed" | "free_delivery";
  value: number;
  minimumPurchase: number;
  usageLimit?: number;
  perCustomerLimit: number;
  eligibleProductIds: Types.ObjectId[];
  eligibleCategoryIds: Types.ObjectId[];
  usedCount: number;
  startsAt?: Date;
  expiresAt?: Date;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const StoreDiscountSchema = new Schema<StoreDiscountRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  kind: { type: String, enum: ["percent", "fixed", "free_delivery"], required: true },
  value: { type: Number, min: 0, required: true, default: 0 },
  minimumPurchase: { type: Number, min: 0, default: 0 },
  usageLimit: { type: Number, min: 1 },
  perCustomerLimit: { type: Number, min: 1, default: 1 },
  eligibleProductIds: { type: [Schema.Types.ObjectId], ref: "Product", default: [] },
  eligibleCategoryIds: { type: [Schema.Types.ObjectId], ref: "ProductCategory", default: [] },
  usedCount: { type: Number, min: 0, default: 0 },
  startsAt: Date,
  expiresAt: Date,
  active: { type: Boolean, default: true },
}, { timestamps: true, collection: "storediscounts" });

StoreDiscountSchema.index({ businessId: 1, code: 1 }, { unique: true });

export const StoreDiscount = (mongoose.models.StoreDiscount as mongoose.Model<StoreDiscountRecord> | undefined)
  ?? model<StoreDiscountRecord>("StoreDiscount", StoreDiscountSchema);
