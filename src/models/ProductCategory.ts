import mongoose, { Schema, model, Types } from "mongoose";

export interface ProductCategoryRecord { _id: Types.ObjectId; businessId: Types.ObjectId; name: string; description?: string; parentId?: Types.ObjectId; status: "active" | "archived"; createdBy: Types.ObjectId; createdAt: Date; updatedAt: Date }
const ProductCategorySchema = new Schema<ProductCategoryRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  name: { type: String, trim: true, required: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 500 },
  parentId: { type: Schema.Types.ObjectId, ref: "ProductCategory" },
  status: { type: String, enum: ["active", "archived"], default: "active" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, collection: "productcategories" });
ProductCategorySchema.index({ businessId: 1, name: 1, parentId: 1 }, { unique: true });
export const ProductCategory = (mongoose.models.ProductCategory as mongoose.Model<ProductCategoryRecord> | undefined) ?? model<ProductCategoryRecord>("ProductCategory", ProductCategorySchema);
