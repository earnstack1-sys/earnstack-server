import mongoose, { Schema, model, Types } from "mongoose";

export interface FinancialCategoryRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  name: string;
  kind: "expense" | "income";
  parentId?: Types.ObjectId;
  isSystem: boolean;
  status: "active" | "archived";
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
const FinancialCategorySchema = new Schema<FinancialCategoryRecord>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    kind: { type: String, enum: ["expense", "income"], required: true },
    parentId: { type: Schema.Types.ObjectId, ref: "FinancialCategory" },
    isSystem: { type: Boolean, default: false },
    status: { type: String, enum: ["active", "archived"], default: "active" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, collection: "financialcategories" },
);
FinancialCategorySchema.index(
  { businessId: 1, kind: 1, name: 1 },
  { unique: true },
);
export const FinancialCategory =
  (mongoose.models.FinancialCategory as
    | mongoose.Model<FinancialCategoryRecord>
    | undefined) ??
  model<FinancialCategoryRecord>("FinancialCategory", FinancialCategorySchema);
